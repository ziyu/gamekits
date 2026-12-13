fn main() {
    #[cfg(feature = "navigation-detour")]
    {
        use std::path::PathBuf;

        println!("cargo:rerun-if-env-changed=GAMEKITS_DETOUR_SOURCE");
        println!("cargo:rerun-if-changed=src/detour_projection.cpp");
        let source = PathBuf::from(
            std::env::var_os("GAMEKITS_DETOUR_SOURCE")
                .expect("Build with scripts/nsh/build.mjs to stage the pinned Detour source"),
        );
        let mut build = cc::Build::new();
        build
            .cpp(true)
            .std("c++17")
            .opt_level(3)
            .flag("-ffp-contract=off")
            .include(source.join("Detour/Include"))
            .file("src/detour_projection.cpp");
        for unit in [
            "Alloc",
            "Assert",
            "Common",
            "NavMesh",
            "NavMeshQuery",
            "Node",
        ] {
            let path = source.join(format!("Detour/Source/Detour{unit}.cpp"));
            println!("cargo:rerun-if-changed={}", path.display());
            build.file(path);
        }
        build.compile("gamekits_detour");
    }
}
