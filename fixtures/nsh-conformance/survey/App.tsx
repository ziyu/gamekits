import { mount } from "nsh";
import { Window } from "nsh/desktop";
import { Survey } from "../scene/Survey";
mount(() => (
  <Window id="main" title="Survey" defaultSize={{ width: 760, height: 560 }}>
    <Survey id="survey" name="航标观测站" />
  </Window>
));
