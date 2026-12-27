import { defineReporter } from "@losoft/basset/reporter";

export default defineReporter((event, options) => {
  if (event.version !== 1) throw Error("Unsupported event version");
  if (event.type === "testCompleted") {
    const { id, profile, variant, status, source } = event.test;
    return (
      [options.prefix, id, profile ?? "offline", variant, status, source].join(
        " ",
      ) + "\n"
    );
  }
});
