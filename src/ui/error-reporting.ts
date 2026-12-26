/** Creates an isolated UI error reporter. Reporter failures use the console fallback. */
export function createUIErrorReporter(onError?: (error: unknown) => void): (error: unknown) => void {
  let reporting = false;
  const fallback = (error: unknown): void => {
    try { console.error(error); } catch { /* The host console may be unavailable. */ }
  };
  return (error) => {
    if (!onError || reporting) {
      fallback(error);
      return;
    }
    reporting = true;
    try {
      const result: unknown = onError(error);
      if (result !== undefined) void Promise.resolve(result).catch(fallback);
    } catch (reporterError) {
      fallback(error);
      fallback(reporterError);
    } finally {
      reporting = false;
    }
  };
}
