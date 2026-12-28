interface DesktopAppBindings {
  SelectDirectory?: () => Promise<string>;
  SelectExecutable?: (title: string) => Promise<string>;
  GetServerURL?: () => Promise<string>;
}

function desktopApp(): DesktopAppBindings | undefined {
  if (typeof window === "undefined") return undefined;
  const w = window as unknown as {
    go?: { desktop?: { App?: DesktopAppBindings } };
  };
  return w.go?.desktop?.App;
}

export function canSelectDirectory(): boolean {
  return typeof desktopApp()?.SelectDirectory === "function";
}

export async function selectDirectory(): Promise<string> {
  const fn = desktopApp()?.SelectDirectory;
  if (!fn) return "";
  return fn();
}

export function canSelectExecutable(): boolean {
  return typeof desktopApp()?.SelectExecutable === "function";
}

export async function selectExecutable(title = ""): Promise<string> {
  const fn = desktopApp()?.SelectExecutable;
  if (!fn) return "";
  return fn(title);
}

export async function getDesktopServerURL(): Promise<string> {
  const fn = desktopApp()?.GetServerURL;
  if (!fn) return "";
  return fn();
}
