import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { SandboxShell } from "./SandboxShell";

mount(() => (
  <Window id="main" title="GameKits Sandbox" defaultSize={{ width: 1280, height: 800 }}>
    <SandboxShell />
  </Window>
));
