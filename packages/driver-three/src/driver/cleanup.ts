/** Teardown attempts every owned cleanup and preserves original failures. */
export function createThreeCleanup() {
  const errors: unknown[] = [];
  return {
    attempt(operation: () => void): void {
      try {
        operation();
      } catch (error) {
        errors.push(error);
      }
    },
    finish(message: string): void {
      if (errors.length === 1) throw errors[0];
      if (errors.length > 1) throw new AggregateError(errors, message, { cause: errors[0] });
    }
  };
}
