/** 行动中心侧栏导航图标。 */
import { IconChecklistOutlineRegular } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'

/**
 * 按侧栏请求的尺寸直接渲染清单图标；可访问标签由侧栏本身提供。
 * @param props - 侧栏传入的图标尺寸与选中态。
 * @returns 装饰性清单图标。
 */
export function ActionCenterIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
  return <IconChecklistOutlineRegular size={size} />
}
