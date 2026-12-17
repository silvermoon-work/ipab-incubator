export function defineMethod<Input, Output>(definition: {
  request: { parse(value: unknown): Input };
  response: { parse(value: unknown): Output };
  handle(
    input: Input,
    context: { signal: AbortSignal },
  ): Output | Promise<Output>;
}) {
  return {
    async invoke(
      input: unknown,
      context: { signal: AbortSignal; emit?: () => void },
    ): Promise<Output> {
      return definition.response.parse(
        await definition.handle(definition.request.parse(input), context),
      );
    },
  };
}
