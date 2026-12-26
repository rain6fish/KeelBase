// SPDX-License-Identifier: Apache-2.0

import { DataSource, DataSourceOptions } from 'typeorm';
import { config } from 'dotenv';
import { resolve } from 'path';
import { AiAuditLog } from '../governance-shared/entities/ai-audit-log.entity';
import { AiDailyUsage } from '../governance-shared/entities/ai-daily-usage.entity';
import { AiToolSideEffect } from '../governance-shared/entities/ai-tool-side-effect.entity';
import { AiAgent } from '../governance-shared/entities/ai-agent.entity';
import { AiConfirmationRequest } from '../governance-shared/entities/ai-confirmation-request.entity';
import { AiGovernancePolicy } from '../governance-shared/entities/ai-governance-policy.entity';
import { AiGovernancePolicyHistory } from '../governance-shared/entities/ai-governance-policy-history.entity';
import { AuditChainLock } from '../common/audit-chain/audit-chain-lock.entity';
import { GovernanceBaseline1785000000001 } from '../migrations-governance/0001-GovernanceBaseline';
import { GovernanceBackfillAuditOutcomeTool1785000000002 } from '../migrations-governance/0002-BackfillAuditOutcomeTool';
import { GovernanceRepairSerialPrimaryKeys1785000000003 } from '../migrations-governance/0003-RepairSerialPrimaryKeys';

// 加载 .env 文件（根据 NODE_ENV 选择环境文件）
const nodeEnv = process.env.NODE_ENV || 'development';
const envFile = nodeEnv === 'production' ? '.env.production'
  : nodeEnv === 'staging' ? '.env.staging'
  : '.env';
config({ path: resolve(__dirname, `../../${envFile}`) });

const dbType = process.env.DB_TYPE || 'sqlite';

/**
 * 配置 GOVERNANCE_DB_*（sqlite 用 GOVERNANCE_DB_PATH；postgres 用 HOST/PORT/USER/PASSWORD/NAME），
 * D2-2 独立治理控制平面：治理台服务独立库连接（schema 从治理实体生成）。
 * 未配置时回落主库 DB_*（但库名独立：sqlite ./data/governance.sqlite / postgres 'governance'）。
 * 供独立治理台服务使用；业务系统仍用主 AppDataSource（上报接入见 D2-3）。
 * 独立文件：TypeORM CLI 要求数据源文件只导出一个 DataSource（migration:generate 等主库迁移不受影响）。
 */
export const GovernanceDataSource = new DataSource({
  type: dbType === 'postgres' ? 'postgres' : 'better-sqlite3',
  ...(dbType === 'postgres'
    ? {
        host: process.env.GOVERNANCE_DB_HOST || process.env.DB_HOST || 'localhost',
        port: parseInt(process.env.GOVERNANCE_DB_PORT || process.env.DB_PORT || '5432', 10),
        username: process.env.GOVERNANCE_DB_USER || process.env.DB_USER || 'postgres',
        password: process.env.GOVERNANCE_DB_PASSWORD || process.env.DB_PASSWORD || 'postgres',
        // 治理库名必须独立（不回落到主库 DB_NAME，避免治理台连业务库）
        database: process.env.GOVERNANCE_DB_NAME || 'governance',
      }
    : {
        // 独立路径（不回落到主库 DB_PATH）
        database: process.env.GOVERNANCE_DB_PATH || './data/governance.sqlite',
      }),
  entities: [
    AiAuditLog,
    AiDailyUsage,
    AiToolSideEffect,
    AiAgent,
    AiConfirmationRequest,
    AiGovernancePolicy,
    AiGovernancePolicyHistory,
    AuditChainLock,
  ],
  // §5.4 部署安全：仅开发/暂存同步建表；生产关闭（fail fast，避免治理库运行时 schema 漂移）。
  synchronize: nodeEnv !== 'production',
  // Governance-owned chain (design: docs/governance-migration-baseline-design-20261223.md §4).
  // The PostgreSQL branch was exercised against a real PostgreSQL 17 on 2026-12-26 (fresh, populated
  // and keyless databases), but `migrationsRun` stays off: enabling it in production is a separate
  // decision, not part of this naming fix.
  // 治理库自有迁移链（design: docs/governance-migration-baseline-design-20261223.md §4）。
  // PG 分支已于 2026-12-26 在临时 PostgreSQL 17 上实跑（空库 / 已填充库 / 无主键库三种形态），
  // 但 `migrationsRun` 仍保持关闭：打开生产开关是单独的一次决定，不在本次命名修复范围内。
  migrations: [GovernanceBaseline1785000000001, GovernanceBackfillAuditOutcomeTool1785000000002, GovernanceRepairSerialPrimaryKeys1785000000003],
  migrationsRun: false,
} as DataSourceOptions);
