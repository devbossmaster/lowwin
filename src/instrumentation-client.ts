// Older WebViews have AbortController but lack its newer signal helpers.
// Install the fallbacks before sign-in or any browser query starts.
if (typeof AbortController === 'function' && typeof AbortSignal === 'function') {
  if (typeof AbortSignal.timeout !== 'function') {
    AbortSignal.timeout = milliseconds => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException('The operation timed out.', 'TimeoutError')), milliseconds);
      return controller.signal;
    };
  }

  if (typeof AbortSignal.any !== 'function') {
    AbortSignal.any = signals => {
      const controller = new AbortController();
      const inputs = Array.from(signals);
      const aborted = inputs.find(signal => signal.aborted);
      if (aborted) {
        controller.abort(aborted.reason);
        return controller.signal;
      }

      const onAbort = (event: Event) => {
        for (const signal of inputs) signal.removeEventListener('abort', onAbort);
        controller.abort((event.currentTarget as AbortSignal).reason);
      };
      for (const signal of inputs) signal.addEventListener('abort', onAbort, { once: true });
      return controller.signal;
    };
  }
}
