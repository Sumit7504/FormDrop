const pendingTasks = new Set<Promise<void>>();

export function runInBackground(task: () => Promise<void>): void {
  const promise = Promise.resolve()
    .then(task)
    .catch(() => {
      // Each background task handles its own errors without logging secrets or content.
    })
    .finally(() => {
      pendingTasks.delete(promise);
    });
  pendingTasks.add(promise);
}

export async function waitForBackgroundTasks(): Promise<void> {
  while (pendingTasks.size > 0) {
    await Promise.allSettled(Array.from(pendingTasks));
  }
}
