import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { SentinelFeature } from './SentinelFeature';
import { useLocale } from '../components/LocaleProvider';
import AnalyticsPage from '../pages/Analytics';
import AuditPage from '../pages/Audit';

/** Sentinel's monitoring surfaces, shown as a native System tab. */
function SystemTabs() {
  const { tr } = useLocale();

  return (
    <Tabs defaultValue="analytics" className="w-full p-2">
      <TabsList className="mb-4">
        <TabsTrigger value="analytics">{tr('nav.analytics')}</TabsTrigger>
        <TabsTrigger value="audit">{tr('nav.audit')}</TabsTrigger>
      </TabsList>
      <TabsContent value="analytics">
        <AnalyticsPage />
      </TabsContent>
      <TabsContent value="audit">
        <AuditPage />
      </TabsContent>
    </Tabs>
  );
}

export default function SentinelSystemView() {
  return (
    <SentinelFeature>
      <SystemTabs />
    </SentinelFeature>
  );
}
