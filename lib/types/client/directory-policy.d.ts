import type { ModelDirectoryResolver } from '@deepseek-ai/dsh-client-ui-model-selection/client';
/**
 * Keep the selector's observable model directory filtered and restore complete catalogs on disposal.
 * @param resolver - Traceable model-directory service.
 * @param hiddenProviders - Current visibility policy.
 * @param subscribe - Observe changes to the durable policy.
 * @returns Disposer for this generation's resolver wrapper and subscriptions.
 */
export declare function installDirectoryVisibilityPolicy(resolver: ModelDirectoryResolver, hiddenProviders: () => ReadonlySet<string>, subscribe: (refresh: () => void) => () => void): () => void;
