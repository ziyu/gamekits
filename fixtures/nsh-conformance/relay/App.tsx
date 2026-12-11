import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { Survey } from "../scene/Survey";
mount(() => (
  <Window id="main" title="Relay" defaultSize={{ width: 680, height: 500 }}>
    <Survey id="relay" name="中继观测站" />
  </Window>
));
