import { Schema } from "effect";
import { UiSchema } from "effect/ui";
import { Html } from "effect/ui/html";

const Message = UiSchema.TaggedEnum({ Clicked: {} });

export const Counter = Html.component({
  name: "Counter",
  model: Schema.Number,
  message: Message,
}).make({
  init: () => 0,
  update: ($) => $.model + 1,
  view: (h, count) => h.button.on("click", Message.Clicked()).children(`Clicked ${count}`),
});
