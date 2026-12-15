import { Service, type Context } from '@deepseek-ai/cordis'
import { AssetsStore } from './store.ts'
import type { AssetInput, AssetLocation, AssetMeta, AssetPage, AssetQuery, AssetsConfig } from './types.ts'

/**
 * 统一素材库服务。
 *
 * 元数据存 SQLite，文件按内容哈希落盘；创作中心、后续视频与配音工作流都以本服务
 * 作为素材的唯一读写入口，避免各自维护一份文件目录。
 */
export class AssetsService extends Service<AssetsConfig> {
  static readonly inject: string[] = []

  /** 底层存储；仅供同一进程内的宿主侧消费者使用。 */
  readonly store: AssetsStore

  constructor(ctx: Context, config: AssetsConfig) {
    super(ctx, 'assets')
    if (!config?.dbPath?.trim()) throw new Error('[assets] 配置缺少必填项 dbPath')
    if (!config?.rootDir?.trim()) throw new Error('[assets] 配置缺少必填项 rootDir')
    this.store = new AssetsStore(config)
    ctx.effect(() => {
      console.log(`[assets] 素材库已就绪 | ${config.dbPath}`)
      return () => {
        this.store.close()
        console.log('[assets] 素材库已关闭')
      }
    })
  }

  /**
   * 写入一条素材。
   * @param input - 文件内容与可选元数据；内容类型缺省时按文件头推断。
   * @returns 新素材的元数据。
   */
  put(input: AssetInput): AssetMeta {
    return this.store.put(input)
  }

  /**
   * 读取单条素材元数据。
   * @param id - 素材标识。
   * @returns 元数据；记录不存在时为 undefined。
   */
  get(id: string): AssetMeta | undefined {
    return this.store.get(id)
  }

  /**
   * 分页列出素材。
   * @param query - 种类、关键词与分页条件。
   * @returns 当前页素材与匹配总数。
   */
  list(query?: AssetQuery): AssetPage {
    return this.store.list(query)
  }

  /**
   * 定位素材文件位置。
   * @param id - 素材标识。
   * @returns 文件路径、内容类型与元数据；记录或文件缺失时为 undefined。
   */
  locate(id: string): AssetLocation | undefined {
    return this.store.locate(id)
  }

  /**
   * 读取素材文件内容。
   * @param id - 素材标识。
   * @returns 文件字节；记录或文件缺失时为 undefined。
   */
  read(id: string): Uint8Array | undefined {
    return this.store.read(id)
  }

  /**
   * 取素材的下载文件名：标题优先，缺失时用 id 前缀加扩展名。
   * @param meta - 素材元数据。
   * @returns 已清理非法字符的文件名。
   */
  filename(meta: AssetMeta): string {
    return this.store.filename(meta)
  }

  /**
   * 删除素材记录，并在无人引用时移除文件。
   * @param id - 素材标识。
   * @returns 是否删除了记录。
   */
  remove(id: string): boolean {
    return this.store.remove(id)
  }

  /** 素材库总量统计。 */
  stats(): { total: number; bytes: number; byKind: Record<string, number> } {
    return this.store.stats()
  }
}

export const name = 'custom-assets'

export default AssetsService
