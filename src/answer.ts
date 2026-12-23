type Message = {
  id: string | undefined;
  phase: string | undefined;
  text: string;
  /** Text received since the last tool call. */
  tail: string;
};

export class Answer {
  #messages: Message[] = [];

  push(text: string, phase?: string, messageId?: string): void {
    if (text === "") return;

    let message = this.#find(phase, messageId);
    if (!message) {
      message = { id: messageId, phase, text: "", tail: "" };
      this.#messages.push(message);
    }
    message.phase ??= phase;
    message.text += text;
    message.tail += text;
  }

  tool(): void {
    for (const message of this.#messages) message.tail = "";
  }

  finish(): string | undefined {
    const final = this.#messages.filter((m) => m.phase === "final_answer");
    const untagged = this.#messages.filter((m) => m.phase === undefined);
    if (final.length) return join(final.map((m) => m.text));
    const candidates = untagged.filter((m) => m.tail.trim());
    return candidates.length === 1 ? candidates[0].tail : undefined;
  }

  #find(phase?: string, id?: string): Message | undefined {
    if (id === undefined) {
      // Without an id, only continue the latest message. An empty tail means
      // a tool call ended it.
      const last = this.#messages.at(-1);
      return last?.id === undefined && last?.phase === phase && last?.tail
        ? last
        : undefined;
    }
    // Fragments may omit the phase, but conflicting phases never merge.
    return this.#messages.findLast(
      (m) =>
        m.id === id &&
        (phase === undefined || m.phase === undefined || m.phase === phase),
    );
  }
}

function join(parts: string[]): string | undefined {
  return parts.filter((part) => part.trim() !== "").join("\n\n") || undefined;
}
