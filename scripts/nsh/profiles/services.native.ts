import { PcmOutput } from "gamekits-nsh";
import { createPcmBackend } from "../../../native/gamekits-audio/ts/backend";
import type { ServicesProfile } from "./service-ports";
export const servicesProfile: ServicesProfile = () => createPcmBackend(new PcmOutput());
