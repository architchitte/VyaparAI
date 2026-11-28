import { useApp } from "@/context/AppContext";
import { translations, type TranslationDict } from "./translations";

export { translations, type TranslationDict };

export function useTranslation() {
  const { uiLanguage, setUiLanguage, toggleUiLanguage } = useApp();
  return {
    t: translations[uiLanguage],
    uiLanguage,
    isHindi: uiLanguage === "hi",
    setUiLanguage,
    toggleUiLanguage,
  };
}
