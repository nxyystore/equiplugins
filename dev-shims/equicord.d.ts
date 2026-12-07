// Ambient shims used only for the standalone `pnpm typecheck` in this repo.
// When the plugin folder is copied into Equicord/src/userplugins, Equicord's own
// tsconfig and real modules replace these declarations.

declare const IS_WEB: boolean;
declare const IS_DISCORD_DESKTOP: boolean;

declare const VencordNative: {
    pluginHelpers: Record<string, Record<string, (...args: any[]) => any>>;
};

declare module "@utils/types" {
    export default function definePlugin<P extends Record<string, any>>(p: P): P;

    export type PluginNative<Exports extends Record<string, (event: any, ...args: any[]) => any>> = {
        [K in keyof Exports]: Exports[K] extends (event: any, ...args: infer A) => infer R
            ? (...args: A) => R extends Promise<any> ? R : Promise<R>
            : never;
    };

    export const enum OptionType {
        STRING,
        NUMBER,
        BIGINT,
        BOOLEAN,
        SELECT,
        SLIDER,
        COMPONENT,
        CUSTOM
    }
}

declare module "@api/Settings" {
    export function definePluginSettings<D extends Record<string, any>>(def: D): {
        def: D;
        store: Record<string, any>;
        plain: Record<string, any>;
        use(filter?: string[]): Record<string, any>;
        pluginName: string;
    };
}

declare module "@utils/Logger" {
    export class Logger {
        constructor(name: string);
        info(...args: any[]): void;
        warn(...args: any[]): void;
        error(...args: any[]): void;
        log(...args: any[]): void;
    }
}

declare module "@utils/discord" {
    export function copyWithToast(text: string, message?: string): void;
}

declare module "@components/Button" {
    export const Button: any;
}

declare module "@components/CodeBlock" {
    export const CodeBlock: any;
}

declare module "@components/Paragraph" {
    export const Paragraph: any;
}

declare module "@webpack/common" {
    export const FluxDispatcher: {
        dispatch(action: any): void;
        subscribe(type: string, handler: (action: any) => void): void;
        unsubscribe(type: string, handler: (action: any) => void): void;
        [key: string]: any;
    };

    export const RestAPI: {
        get(opts: any): Promise<any>;
        post(opts: any): Promise<any>;
        put(opts: any): Promise<any>;
        patch(opts: any): Promise<any>;
        del(opts: any): Promise<any>;
        [key: string]: any;
    };

    export const UserStore: any;
    export const ChannelStore: any;
    export const GuildStore: any;
    export const MessageStore: any;
    export const SelectedChannelStore: any;
    export const PermissionStore: any;
    export const Constants: any;
    export const Alerts: any;
    export const showToast: (opts: any) => void;
    export const useStateFromStores: any;

    export const React: {
        createElement: (...args: any[]) => any;
        Fragment: any;
        [key: string]: any;
    };
    export const useEffect: (effect: () => void | (() => void), deps?: readonly unknown[]) => void;
    export const useReducer: <S, A>(reducer: (state: S, action: A) => S, initial: S) => [S, (action: A) => void];
    export const useState: <S>(initial: S | (() => S)) => [S, (value: S | ((prev: S) => S)) => void];
    export const useRef: <T>(initial: T) => { current: T };
    export const useMemo: <T>(factory: () => T, deps?: readonly unknown[]) => T;
    export const useCallback: <T extends (...args: any[]) => any>(callback: T, deps?: readonly unknown[]) => T;
}

declare module "@webpack" {
    export function findByPropsLazy(...props: string[]): any;
    export function findByCodeLazy(...fragments: string[]): any;
    export function findStoreLazy(name: string): any;
}

declare namespace JSX {
    interface Element extends React.ReactElement<any, any> {}
    interface IntrinsicElements {
        [elemName: string]: any;
    }
}
