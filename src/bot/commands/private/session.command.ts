import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { InputFile } from 'grammy';

import { creatorId } from '@bot/creator';

import * as redisClient from '@db/redis.client';

import type { GrammyMiddleware } from '@app-types/context';

/**
 * Builds the dump text batch by batch; the result equals JSON.stringify({ sessions }, null, 2).
 * @yields {string} The next part of the dump
 */
export async function* sessionDumpParts(): AsyncGenerator<string> {
  let written = 0;

  yield '{\n  "sessions": [';

  for await (const batch of redisClient.iterateUniqueChatRecords()) {
    let part = '';

    for (const record of batch) {
      part += `${written === 0 ? '\n' : ',\n'}    ${JSON.stringify(record, null, 2).replaceAll('\n', '\n    ')}`;
      written += 1;
    }

    if (part) {
      yield part;
    }
  }

  yield written === 0 ? ']\n}' : '\n  ]\n}';
}

export class SessionCommand {
  /**
   * Initializes the session command with the bot start time.
   * @param startTime - The time when the bot was started.
   */
  constructor(private startTime: Date) {}

  /**
   * Handle /session
   * Returns session file
   * @returns The Grammy middleware function for /session.
   */
  middleware(): GrammyMiddleware {
    /**
     * Handles the /session command and replies with a session dump file.
     * @param context - Grammy bot context.
     */
    // eslint-disable-next-line unicorn/consistent-function-scoping
    return async (context) => {
      const chatId = context?.update?.message?.chat?.id;

      if (chatId === creatorId) {
        const fileName = `telegraf-chat-session-${this.startTime.toISOString()}.json`;
        const filePath = path.join(tmpdir(), `${randomUUID()}-${fileName}`);

        try {
          // The dump goes to a file batch by batch, so the full session list never sits in memory
          await pipeline(Readable.from(sessionDumpParts()), createWriteStream(filePath));
          await context.replyWithDocument(new InputFile(filePath, fileName));
        } finally {
          await rm(filePath, { force: true });
        }
      }
    };
  }
}
