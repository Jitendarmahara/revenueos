declare module "aircall-everywhere" {
  interface AircallWorkspaceOptions {
    onLogin?: (settings: unknown) => void;
    onLogout?: () => void;
    domToLoadWorkspace: string;
    size?: "big" | "small" | "auto";
    debug?: boolean;
    integrationToLoad?: "zendesk" | "hubspot";
  }
  export default class AircallWorkspace {
    constructor(opts: AircallWorkspaceOptions);
    on(event: string, handler: (payload: any) => void): void;
    removeListener(event: string): void;
    send(event: string, payload?: unknown, callback?: (success: boolean, data: any) => void): void;
    isLoggedIn(callback: (res: boolean) => void): void;
  }
}
