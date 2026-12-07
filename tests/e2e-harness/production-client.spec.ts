import type { TelegramClient } from 'teleproto';

import { guardProductionClient, isWriteRequest, ProductionSendError } from '@e2e/harness/telegram-client';

const createFakeClient = () => {
  const sent: string[] = [];

  const client = {
    invoke: async (request: { className: string }) => {
      sent.push(request.className);

      return 'ok';
    },
    async sendMessage(this: { invoke: (request: { className: string }) => Promise<unknown> }) {
      return this.invoke({ className: 'messages.SendMessage' });
    },
  };

  return { client: client as unknown as TelegramClient, sent };
};

describe(isWriteRequest.name, () => {
  it.each(['messages.SendMessage', 'messages.ForwardMessages', 'channels.CreateChannel', 'channels.EditAdmin', 'messages.ReadHistory'])(
    'treats %s as a write',
    (name) => {
      expect(isWriteRequest(name)).toBe(true);
    },
  );

  it.each(['messages.RequestAppWebView', 'messages.GetHistory', 'contacts.ResolveUsername', 'users.GetFullUser', 'help.GetConfig'])(
    'treats %s as a read',
    (name) => {
      expect(isWriteRequest(name)).toBe(false);
    },
  );
});

describe(guardProductionClient.name, () => {
  it('refuses a write through any helper on production', async () => {
    const { client, sent } = createFakeClient();
    const guarded = guardProductionClient(client, 'prod');

    await expect(guarded.sendMessage('peer', { message: 'x' })).rejects.toThrow(ProductionSendError);
    expect(sent).toEqual([]);
  });

  it('lets reads through on production', async () => {
    const { client, sent } = createFakeClient();
    const guarded = guardProductionClient(client, 'prod');

    await guarded.invoke({ className: 'messages.GetHistory' } as Parameters<TelegramClient['invoke']>[0]);
    expect(sent).toEqual(['messages.GetHistory']);
  });

  it('leaves the stage client as it is', () => {
    const { client } = createFakeClient();

    expect(guardProductionClient(client, 'stage')).toBe(client);
  });
});
