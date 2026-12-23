import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
/** Browser half of the provider-display settings plugin. */

import type { Context as ClientContext } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { PROVIDER_VISIBILITY_SETTINGS_NAMESPACE } from '../provider-visibility-shared.ts'
import { createVisibilityForm } from './settings-form.ts'
import type { ProviderVisibilitySettings } from '../provider-visibility.ts'
import { ProviderVisibilitySection, type ProviderVisibilitySectionInjected } from './ProviderVisibilitySection.tsx'
import { en, zh, type ProviderVisibilityKey } from './locales.ts'
import { ProviderVisibilityStore } from './store.ts'
import { installDirectoryVisibilityPolicy } from './directory-policy.ts'

export type { ProviderVisibilitySectionInjected, ProviderVisibilitySectionProps } from './ProviderVisibilitySection.tsx'
export type { ProviderVisibilityState } from './store.ts'
export type { ProviderVisibilityKey } from './locales.ts'

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** Provider visibility settings copy. */
    'settings.providerVisibility': ProviderVisibilityKey
  }
}

const NS = 'settings.providerVisibility'

/** Browser services required by this plugin. */
export const inject = ['slots', 'locale', 'modelDirectories', 'remote', 'remote:models', 'configForms']

function hiddenProvidersOf(value: ProviderVisibilitySettings | undefined): Set<string> {
  return new Set(value?.hiddenProviders ?? [])
}

/** Register the Model list page and keep its provider directory current. */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-provider-visibility: copy dictionaries')
  const projection = createVisibilityForm(
    ctx.configForms.get<ProviderVisibilitySettings>(PROVIDER_VISIBILITY_SETTINGS_NAMESPACE),
    ctx.configForms.describe(),
  )
  ctx.effect(() => projection.dispose, 'ui-provider-visibility: decoded configuration values')
  const scope = projection.form
  const hiddenProviders = (): ReadonlySet<string> => hiddenProvidersOf(scope.getSnapshot().value)
  ctx.effect(() => installDirectoryVisibilityPolicy(ctx.modelDirectories, hiddenProviders, refresh => scope.subscribe(refresh)), 'ui-provider-visibility: provider directory policy')
  const controller = new ProviderVisibilityStore(async () => {
    const response = await ctx.remote.models.catalog()
    if (!response.ok) throw new Error(response.error.message)
    return response.value
  })
  const setProviderVisible = async (provider: string, visible: boolean): Promise<void> => {
    const current = scope.getSnapshot().value
    if (current === undefined) throw new Error(t('unavailable'))
    const hidden = hiddenProvidersOf(current)
    if (visible) hidden.delete(provider)
    else hidden.add(provider)
    if (!await scope.set('hiddenProviders', [...hidden].sort())) throw new Error(t('saveFailed'))
  }
  const t = ctx.locale.bind(NS)
  const injected = (): ProviderVisibilitySectionInjected => ({
    controller,
    hooks: { snapshot: controller.store },
    settings: scope,
    setProviderVisible,
    saveRedirects: async rules => {
      if (!await scope.set('redirects', rules)) throw new Error(t('saveFailed'))
    },
    t,
  })

  ctx.effect(() => {
    const refresh = (): void => {
      if (controller.store.getSnapshot().status !== 'idle') void controller.load()
    }
    const disposers = [
      scope.subscribe(refresh),
      ctx.remote.$on('llm/adapters-updated', refresh),
      ctx.remote.$on('llm/models-updated', refresh),
      ctx.remote.$on('credentials/record-updated', refresh),
      ctx.remote.$on('credentials/reference-updated', refresh),
      ctx.remote.$on('settings/document-updated', refresh),
      ctx.on('connection/reset', refresh),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, 'ui-provider-visibility: provider directory invalidations')

  ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
    name: 'plugins.bundle.config',
    key: 'dsh-provider-visibility',
    inject: injected,
    children: { 'settings.model-redirect.picker': { kind: 'single', scope: 'root' } },
  }, ProviderVisibilitySection))
}
