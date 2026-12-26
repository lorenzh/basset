// Match the text checks accepted by a v1 conversation. An unrecognized
// operation or a missing answer cannot satisfy a manual check.
export function matchesAnswer(answer, rule) {
  if (typeof answer !== "string" || typeof rule?.text !== "string")
    return false;
  switch (rule.op) {
    case "answer.eq":
      return answer.trim() === rule.text;
    case "answer.contains":
      return answer.includes(rule.text);
    case "answer.absent":
      return !answer.includes(rule.text);
    default:
      return false;
  }
}
