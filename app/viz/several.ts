'use client';

import { createContext, useContext } from 'react';

/**
 * The dashboard variables that take several values. A chart read on its own
 * has no dashboard to tell the server which they are, so its address does.
 */
export const SeveralVariables = createContext<string[]>([]);

export const useSeveralVariables = (): string[] =>
  useContext(SeveralVariables);
