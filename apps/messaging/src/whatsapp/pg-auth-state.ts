import { Prisma, PrismaClient } from '../generated/prisma/client';
import {
  AuthenticationState,
  BufferJSON,
  SignalDataSet,
  SignalDataTypeMap,
  initAuthCreds,
  proto,
} from '@whiskeysockets/baileys';

const CREDS = { type: 'creds', id: 'creds' };

function toJson(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value, BufferJSON.replacer));
}

function fromJson(value: Prisma.JsonValue): any {
  return JSON.parse(JSON.stringify(value), BufferJSON.reviver);
}

/**
 * The Baileys auth state kept in Postgres, a drop-in for useMultiFileAuthState.
 * Only one process may use a session at a time: two sockets on one session kick each other off.
 */
export async function usePostgresAuthState(
  db: PrismaClient,
): Promise<{ state: AuthenticationState; saveCreds: () => Promise<void> }> {
  const row = await db.whatsAppAuth.findUnique({ where: { type_id: CREDS } });
  const creds = row ? fromJson(row.value) : initAuthCreds();

  return {
    state: {
      creds,
      keys: {
        get: async <T extends keyof SignalDataTypeMap>(type: T, ids: string[]) => {
          const rows = await db.whatsAppAuth.findMany({ where: { type, id: { in: ids } } });
          const data: { [id: string]: SignalDataTypeMap[T] } = {};
          for (const r of rows) {
            let value = fromJson(r.value);
            if (type === 'app-state-sync-key') value = proto.Message.AppStateSyncKeyData.fromObject(value);
            data[r.id] = value;
          }
          return data;
        },
        set: async (data: SignalDataSet) => {
          const upserts: Array<Prisma.PrismaPromise<unknown>> = [];
          const deletes: Array<{ type: string; id: string }> = [];
          for (const [type, values] of Object.entries(data)) {
            for (const [id, value] of Object.entries(values ?? {})) {
              if (value) {
                const json = toJson(value);
                upserts.push(
                  db.whatsAppAuth.upsert({
                    where: { type_id: { type, id } },
                    create: { type, id, value: json },
                    update: { value: json },
                  }),
                );
              } else {
                deletes.push({ type, id });
              }
            }
          }
          const ops = deletes.length ? [...upserts, db.whatsAppAuth.deleteMany({ where: { OR: deletes } })] : upserts;
          if (ops.length) await db.$transaction(ops);
        },
      },
    },
    saveCreds: async () => {
      const value = toJson(creds);
      await db.whatsAppAuth.upsert({ where: { type_id: CREDS }, create: { ...CREDS, value }, update: { value } });
    },
  };
}

/** Deletes the whole session (creds and keys). The next start pairs fresh. */
export async function clearPostgresAuthState(db: PrismaClient): Promise<void> {
  await db.whatsAppAuth.deleteMany();
}
