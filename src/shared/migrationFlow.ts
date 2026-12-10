export interface MigrationSource {
  bundle?: { path: string; encrypted: boolean };
  identity: string;
}

export type Work = (
  label: string,
  task: () => Promise<void>,
  options?: { onError?: (message: string) => void; isPicker?: boolean; allowNavigation?: boolean; onCancel?: () => void },
) => Promise<void>;
