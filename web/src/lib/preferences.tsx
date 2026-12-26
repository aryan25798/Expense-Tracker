"use client";

import React, { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { apiClient, type UserPreferences } from "./api-client";

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  density: "comfortable",
  date_format: "DD MMM YYYY",
  number_locale: "en-IN",
  dashboard_period_days: 30,
  dashboard_sections: {
    cash_flow: true,
    obligations: true,
    spending: true,
    investments: true,
    goals: true,
    accounts: true,
    recent: true,
  },
  default_source_account_id: null,
  default_expense_account_id: null,
  default_income_account_id: null,
  notify_bills: true,
  notify_budgets: true,
  notify_credit_cards: true,
  notify_insurance: true,
};

interface PreferencesContextValue {
  prefs: UserPreferences;
  loaded: boolean;
  refresh: () => Promise<void>;
  update: (next: UserPreferences) => Promise<UserPreferences>;
}

const PreferencesContext = createContext<PreferencesContextValue>({
  prefs: DEFAULT_USER_PREFERENCES,
  loaded: false,
  refresh: async () => undefined,
  update: async (next) => next,
});

export function PreferencesProvider({ children }: { children: ReactNode }) {
  const [prefs, setPrefs] = useState<UserPreferences>(DEFAULT_USER_PREFERENCES);
  const [loaded, setLoaded] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const res = await apiClient.getPreferences();
      setPrefs(res.data);
    } catch {
      // Keep defaults if preferences fail to load
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-density", prefs.density);
    }
  }, [prefs.density]);

  const update = useCallback(
    async (next: UserPreferences): Promise<UserPreferences> => {
      const previous = prefs;
      setPrefs(next);
      try {
        const res = await apiClient.updatePreferences(next);
        setPrefs(res.data);
        return res.data;
      } catch (err) {
        setPrefs(previous);
        throw err;
      }
    },
    [prefs],
  );

  return (
    <PreferencesContext.Provider value={{ prefs, loaded, refresh, update }}>
      {children}
    </PreferencesContext.Provider>
  );
}

export function usePreferences(): PreferencesContextValue {
  return useContext(PreferencesContext);
}
