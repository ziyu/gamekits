#include "DetourAlloc.h"
#include "DetourNavMesh.h"
#include "DetourNavMeshQuery.h"

#include <cmath>
#include <cstdint>
#include <cstring>
#include <memory>
#include <new>

namespace {
constexpr int mesh_set_magic = 'M' << 24 | 'S' << 16 | 'E' << 8 | 'T';
constexpr std::size_t record_bytes = 16;
static_assert(sizeof(float) == 4 && sizeof(dtTileRef) == 4 && sizeof(dtPolyRef) == 4);
static_assert(sizeof(dtNavMeshParams) == 28 && sizeof(dtMeshHeader) == 100);

struct Projection {
    std::unique_ptr<dtNavMesh, decltype(&dtFreeNavMesh)> mesh{dtAllocNavMesh(), dtFreeNavMesh};
    std::unique_ptr<dtNavMeshQuery, decltype(&dtFreeNavMeshQuery)> query{
        dtAllocNavMeshQuery(), dtFreeNavMeshQuery};
};

struct Reader {
    const unsigned char* bytes;
    std::size_t remaining;

    template<typename T> bool read(T& value) {
        if (remaining < sizeof(value)) return false;
        std::memcpy(&value, bytes, sizeof(value));
        bytes += sizeof(value);
        remaining -= sizeof(value);
        return true;
    }

    template<typename T> const T* take(int count) {
        if (count < 0) return nullptr;
        const auto size = (std::size_t(count) * sizeof(T) + 3) & ~std::size_t(3);
        if (remaining < size) return nullptr;
        const auto* result = reinterpret_cast<const T*>(bytes);
        bytes += size;
        remaining -= size;
        return result;
    }
};

// MSET v1 is recast-navigation-js's aligned Detour layout. Check array and index
// bounds before giving the native importer this copy of the adapter-owned artifact.
bool valid_tile(const unsigned char* data, std::size_t size) {
    Reader tile{data, size};
    dtMeshHeader h;
    if (!tile.read(h) || h.magic != DT_NAVMESH_MAGIC || h.version != DT_NAVMESH_VERSION ||
        h.vertCount <= 0 || h.polyCount <= 0 || h.maxLinkCount <= 0 ||
        h.offMeshBase != h.detailMeshCount || h.offMeshBase < 0 || h.offMeshBase > h.polyCount ||
        h.offMeshConCount != h.polyCount - h.offMeshBase) return false;
    using Vertex = float[3];
    using DetailTriangle = unsigned char[4];
    const auto* verts = tile.take<Vertex>(h.vertCount);
    const auto* polys = tile.take<dtPoly>(h.polyCount);
    const auto* links = tile.take<dtLink>(h.maxLinkCount);
    const auto* details = tile.take<dtPolyDetail>(h.detailMeshCount);
    const auto* detail_verts = tile.take<Vertex>(h.detailVertCount);
    const auto* triangles = tile.take<DetailTriangle>(h.detailTriCount);
    const auto* nodes = tile.take<dtBVNode>(h.bvNodeCount);
    const auto* connections = tile.take<dtOffMeshConnection>(h.offMeshConCount);
    if (!verts || !polys || !links || !details || !detail_verts || !triangles || !nodes ||
        !connections || tile.remaining != 0) return false;
    for (int i = 0; i < h.polyCount; ++i) {
        const auto& poly = polys[i];
        const bool ground = i < h.offMeshBase;
        if (poly.getType() != (ground ? DT_POLYTYPE_GROUND : DT_POLYTYPE_OFFMESH_CONNECTION) ||
            (ground ? (poly.vertCount < 3 || poly.vertCount > DT_VERTS_PER_POLYGON) : poly.vertCount != 2))
            return false;
        for (int j = 0; j < poly.vertCount; ++j) {
            const auto neighbor = poly.neis[j];
            if (poly.verts[j] >= h.vertCount ||
                ((neighbor & DT_EXT_LINK) == 0 && neighbor > h.offMeshBase)) return false;
        }
        if (!ground) continue;
        const auto& detail = details[i];
        if (std::uint64_t(detail.vertBase) + detail.vertCount > std::uint64_t(h.detailVertCount) ||
            std::uint64_t(detail.triBase) + detail.triCount > std::uint64_t(h.detailTriCount)) return false;
        for (int t = 0; t < detail.triCount; ++t) {
            const auto& triangle = triangles[detail.triBase + t];
            for (int j = 0; j < 3; ++j)
                if (triangle[j] >= poly.vertCount + detail.vertCount) return false;
        }
    }
    for (int i = 0; i < h.offMeshConCount; ++i)
        if (connections[i].poly != h.offMeshBase + i) return false;
    for (int i = 0; i < h.bvNodeCount; ++i) {
        const int index = nodes[i].i;
        if (index >= h.offMeshBase || -std::int64_t(index) > h.bvNodeCount - i) return false;
    }
    return true;
}
} // namespace

extern "C" void* gamekits_detour_open(const unsigned char* bytes, std::size_t size) {
    Reader data{bytes, size};
    int magic, version, count;
    dtNavMeshParams params;
    if (!data.read(magic) || magic != mesh_set_magic || !data.read(version) || version != 1 ||
        !data.read(count) || count <= 0 || !data.read(params) ||
        params.maxTiles < count || params.maxTiles > (1 << 20) ||
        params.maxPolys <= 0 || params.maxPolys > (1 << 20) ||
        !(std::isfinite(params.tileWidth) && params.tileWidth > 0 &&
          std::isfinite(params.tileHeight) && params.tileHeight > 0)) return nullptr;
    std::unique_ptr<Projection> projection(new (std::nothrow) Projection);
    if (!projection || !projection->mesh || !projection->query ||
        dtStatusFailed(projection->mesh->init(&params))) return nullptr;
    for (int tile = 0; tile < count; ++tile) {
        dtTileRef ref;
        int tile_size;
        if (!data.read(ref) || ref == 0 || !data.read(tile_size) ||
            tile_size <= 0 || tile_size % 4 != 0 || std::size_t(tile_size) > data.remaining)
            return nullptr;
        auto* copy = static_cast<unsigned char*>(dtAlloc(tile_size, DT_ALLOC_PERM));
        if (!copy) return nullptr;
        std::memcpy(copy, data.bytes, tile_size);
        if (!valid_tile(copy, tile_size) ||
            dtStatusFailed(projection->mesh->addTile(copy, tile_size, DT_TILE_FREE_DATA, ref, nullptr))) {
            dtFree(copy);
            return nullptr;
        }
        data.bytes += tile_size;
        data.remaining -= tile_size;
    }
    // Projection does not use Detour's pathfinding node pool.
    if (data.remaining != 0 || dtStatusFailed(projection->query->init(projection->mesh.get(), 4)))
        return nullptr;
    return projection.release();
}

extern "C" void gamekits_detour_close(void* projection) {
    delete static_cast<Projection*>(projection);
}

extern "C" void gamekits_detour_project(const void* handle, const float* extents,
                                         std::uint16_t include_flags, unsigned char* records,
                                         std::size_t count) {
    const auto& query = *static_cast<const Projection*>(handle)->query;
    dtQueryFilter filter;
    filter.setIncludeFlags(include_flags);
    for (std::size_t i = 0; i < count; ++i, records += record_bytes) {
        float point[3];
        std::memcpy(point, records, sizeof(point));
        dtPolyRef ref = 0;
        float closest[3];
        // Detour already computed the closest point on the selected polygon to rank it.
        if (dtStatusSucceed(query.findNearestPoly(point, extents, &filter, &ref, closest)) && ref)
            std::memcpy(records, closest, sizeof(closest));
        std::memcpy(records + sizeof(point), &ref, sizeof(ref));
    }
}
