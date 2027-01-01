import { useSyncExternalStore } from "react";

const never = () => () => undefined;

/** False while the server draws the page. For parts that depend on the viewer's own clock. */
export const useMounted = () => useSyncExternalStore(never, () => true, () => false);
