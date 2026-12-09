import { PageHeader } from '../components/ui';
import { TimePrefsPanel } from '../components/TimePrefs';
import { PasskeysPanel } from '../components/Passkeys';
import { HomePrefPanel } from '../components/HomePref';

export default function PreferencesPage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Preferencias" />
      <TimePrefsPanel />
      <HomePrefPanel />
      <PasskeysPanel />
    </div>
  );
}
