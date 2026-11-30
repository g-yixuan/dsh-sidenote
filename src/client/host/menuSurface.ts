import * as primitives from '@deepseek-ai/dsh-client-ui-primitives'
import type { ComponentProps, ComponentType, ComponentPropsWithRef } from 'react'

/** The supported 0.2.2 hosts expose MenuSurface; the older development types do not. */
export const MenuSurface = (primitives as unknown as {
  MenuSurface?: ComponentType<ComponentPropsWithRef<'div'>>
}).MenuSurface ?? 'div'

/** Native 0.2.2 tooltips can escape a scrolling menu via the body portal. */
export const MenuTooltip = primitives.Tooltip as ComponentType<ComponentProps<typeof primitives.Tooltip> & { portal: boolean }>
