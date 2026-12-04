import { createContext, useContext } from "react";

/**
 * Why every kit control under a FieldScope is disabled (a project opened read-only), or null
 * outside one. Buttons show it as their disabled reason; inputs, selects and switches disable.
 */
export const EditScopeContext = createContext<string | null>(null);

export const useScopeReason = (): string | null => useContext(EditScopeContext);
