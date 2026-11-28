import React, { createContext, useCallback, useContext, useMemo, useState } from "react";

export type UiLanguage = "hi" | "en";

type LanguageValue = {
  uiLanguage: UiLanguage;
  setUiLanguage: (language: UiLanguage) => void;
  toggleUiLanguage: () => void;
};

const LanguageContext = createContext<LanguageValue | null>(null);

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [uiLanguage, setUiLanguage] = useState<UiLanguage>("hi");
  const toggleUiLanguage = useCallback(() => {
    setUiLanguage((current) => (current === "hi" ? "en" : "hi"));
  }, []);
  const value = useMemo(
    () => ({ uiLanguage, setUiLanguage, toggleUiLanguage }),
    [uiLanguage, toggleUiLanguage],
  );
  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("useLanguage must be used inside LanguageProvider");
  return context;
}
