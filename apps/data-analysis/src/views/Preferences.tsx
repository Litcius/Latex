import { type LanguagePreference, type ThemePreference, useSettings } from '../../../../src/state/settings';
import { t } from '../i18n';

export function Preferences() {
  const { theme, language, update } = useSettings();
  return (
    <div className="preferences">
      <label>
        <span className="hint">{t('Theme')}</span>
        <select value={theme} onChange={(e) => update({ theme: e.target.value as ThemePreference })}>
          <option value="system">{t('System')}</option>
          <option value="light">{t('Light')}</option>
          <option value="dark">{t('Dark')}</option>
        </select>
      </label>
      <label>
        <span className="hint">{t('Language')}</span>
        <select value={language} onChange={(e) => update({ language: e.target.value as LanguagePreference })}>
          <option value="system">{t('System')}</option>
          <option value="en">English</option>
          <option value="ko">한국어</option>
        </select>
      </label>
    </div>
  );
}
