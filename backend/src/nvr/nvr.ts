import { FrigateProvider } from './frigate.provider';
import { LightNvrProvider } from './lightnvr.provider';
import { nvrProviderId, type NvrProvider } from './nvr.types';

/** Select the recorder driver once per process from NVR_PROVIDER. */
export function createNvrProvider(): NvrProvider {
  return nvrProviderId() === 'lightnvr' ? new LightNvrProvider() : new FrigateProvider();
}
