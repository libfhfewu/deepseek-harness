import { Service, type Context } from '@deepseek-ai/cordis'
import { defineTool } from '@deepseek-ai/dsh-tools'

/**
 * 样板插件配置结构。
 */
export interface HelloStarterConfig {
  /** 返回信息中的默认问候前缀。 */
  greeting?: string
}

/**
 * 样板服务（演示如何在 Cordis 中暴露可供其他插件注入的服务）。
 */
export class HelloStarterService extends Service<HelloStarterConfig> {
  static readonly inject = ['tools']

  constructor(ctx: Context, config: HelloStarterConfig) {
    super(ctx, 'helloStarter', true)
    const greeting = config.greeting ?? '你好'

    // 注册面向模型的工具；插件卸载时 Cordis 会自动注销该工具
    ctx.tools.register(
      defineTool({
        name: 'hello_starter',
        description: '验证自研插件基线是否已挂载并可被模型正常调用的示例工具。',
        parameters: {
          name: {
            type: 'string',
            required: true,
            description: '要问候的对象名称',
          },
        },
        output: {
          schema: {
            type: 'object',
            additionalProperties: false,
            properties: {
              message: { type: 'string', required: true },
              timestamp: { type: 'string', required: true },
            },
          },
          render: (_args, value) => [
            { type: 'text', text: `${value.message}（${value.timestamp}）` },
          ],
        },
        async execute(args) {
          return {
            message: `${greeting}，${args.name}！自研插件基线运行正常。`,
            timestamp: new Date().toISOString(),
          }
        },
      }),
    )

    // 演示可逆副作用：插件卸载时自动执行清理回调
    ctx.effect(() => {
      console.log('[hello-starter] 自研样板插件已加载，工具 hello_starter 已就绪')
      return () => {
        console.log('[hello-starter] 自研样板插件已卸载')
      }
    })
  }
}

export const name = 'hello-starter'

export default HelloStarterService
