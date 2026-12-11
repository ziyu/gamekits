import { PcmOutput } from "gamekits-nsh";
import { createPcmBackend } from "../../../native/gamekits-audio/ts/backend";
import type { ServicesProfile } from "../../../fixtures/nsh-conformance/services/types";
import { openSlotStore } from "./slot-store.native";
export const servicesProfile: ServicesProfile = () => ({
  ...createPcmBackend(new PcmOutput()),
  store: openSlotStore(),
  closeStore: async () => {}
});
