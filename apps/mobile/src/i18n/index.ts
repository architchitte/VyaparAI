import { useLanguage } from "./LanguageContext";
import { translations, type TranslationDict } from "./translations";

export { translations, type TranslationDict };
export { LanguageProvider, useLanguage, type UiLanguage } from "./LanguageContext";

export function useTranslation() {
  const { uiLanguage, setUiLanguage, toggleUiLanguage } = useLanguage();
  return {
    t: translations[uiLanguage],
    uiLanguage,
    isHindi: uiLanguage === "hi",
    setUiLanguage,
    toggleUiLanguage,
  };
}
