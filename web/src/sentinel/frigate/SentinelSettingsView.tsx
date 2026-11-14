import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import type { SettingsPageProps } from '@/views/settings/SingleSectionPage';
import { SentinelFeature } from './SentinelFeature';
import { useLocale } from '../components/LocaleProvider';
import RulesPage from '../pages/Rules';
import ZonesPage from '../pages/Zones';
import ChannelsPage from '../pages/Channels';
import UsersPage from '../pages/Users';
import MfaPage from '../pages/Mfa';

/**
 * Sentinel's unique configuration surfaces, shown as one native Settings
 * section. The duplicate pages (cameras/watch/events/faces) are gone — those
 * live in Frigate itself.
 */
function SettingsTabs() {
  const { tr } = useLocale();

  return (
    <Tabs defaultValue="rules" className="w-full">
      <TabsList className="mb-4 flex-wrap">
        <TabsTrigger value="rules">{tr('nav.rules')}</TabsTrigger>
        <TabsTrigger value="areas">{tr('nav.zones')}</TabsTrigger>
        <TabsTrigger value="channels">{tr('nav.channels')}</TabsTrigger>
        <TabsTrigger value="users">{tr('nav.users')}</TabsTrigger>
        <TabsTrigger value="mfa">{tr('nav.mfa')}</TabsTrigger>
      </TabsList>
      <TabsContent value="rules">
        <RulesPage />
      </TabsContent>
      <TabsContent value="areas">
        <ZonesPage />
      </TabsContent>
      <TabsContent value="channels">
        <ChannelsPage />
      </TabsContent>
      <TabsContent value="users">
        <UsersPage />
      </TabsContent>
      <TabsContent value="mfa">
        <MfaPage />
      </TabsContent>
    </Tabs>
  );
}

export default function SentinelSettingsView(_props: SettingsPageProps) {
  return (
    <SentinelFeature>
      <SettingsTabs />
    </SentinelFeature>
  );
}
