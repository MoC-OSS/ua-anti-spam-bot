import { Bot } from 'grammy';
import type { Chats, User } from 'grammy-testing';
import { prepareBot } from 'grammy-testing';

import { StatisticsCommand } from '@bot/commands/private/statistics.command';
import { getBeforeAnyComposer } from '@bot/composers/before-any.composer';
import { i18n } from '@bot/i18n';
import { stateMiddleware } from '@bot/middleware/state.middleware';

import type { GrammyContext } from '@app-types/context';

import { mockChatSession } from '@test-helpers/session-mocks';

const { mockIterateChatRecords, mockAppendToSheet } = vi.hoisted(() => ({
  mockIterateChatRecords: vi.fn(),
  mockAppendToSheet: vi.fn(),
}));

vi.mock('@db/redis.client', () => ({
  iterateChatRecords: mockIterateChatRecords,
}));

vi.mock('@services/statistics-google.service', () => ({
  statisticsGoogleService: {
    appendToSheet: mockAppendToSheet,
  },
}));

vi.mock('@utils/optimize-write-context.util', () => ({
  optimizeWriteContextUtility: vi.fn(() => ({ update: {}, state: {} })),
}));

const mockChatSessions = [
  {
    id: '-100',
    payload: {
      chatType: 'supergroup',
      isBotAdmin: true,
      botRemoved: false,
      chatMembersCount: 100,
      chatSettings: {
        airRaidAlertSettings: {
          notificationMessage: true,
          state: 'Київська',
        },
        disableSwindlerMessage: false,
        disableDeleteAntisemitism: false,
        disableNsfwFilter: false,
        disableStrategicInfo: false,
        disableDeleteMessage: false,
        disableDeleteServiceMessage: false,
        enableDeleteCards: false,
        enableDeleteUrls: false,
        enableDeleteLocations: false,
        enableDeleteMentions: false,
        enableDeleteForwards: false,
        enableDeleteCounteroffensive: false,
        enableDeleteRussian: false,
        enableWarnRussian: false,
        enableDeleteObscene: false,
        enableDeleteDenylist: false,
        enableWarnObscene: false,
        enableAdminCheck: false,
        enableDeleteChannelMessages: false,
        disableChatWhileAirRaidAlert: false,
      },
    },
  },
  {
    id: '-200',
    payload: {
      chatType: 'group',
      isBotAdmin: false,
      botRemoved: true,
      chatMembersCount: 50,
      chatSettings: null,
    },
  },
  {
    id: '300',
    payload: {
      chatType: 'private',
      isBotAdmin: false,
      botRemoved: false,
      chatMembersCount: 1,
      chatSettings: null,
    },
  },
];

let chats: Chats<GrammyContext>;
let user: User<GrammyContext>;

const bot = new Bot<GrammyContext>('mock');
const statsCommand = new StatisticsCommand();
const { mockChatSessionMiddleware } = mockChatSession({});

const batchesOf = (...batches: unknown[][]) =>
  async function* iterate() {
    yield* batches.map((records) => ({ records, scannedKeys: records.length + 10 }));
  };

const sentTexts = () => chats.outgoing.getAll<'sendMessage'>().map((request) => request?.payload.text);

const sendStatistics = async () => {
  await user.sendCommand('/statistics');
  await statsCommand.currentRun;
};

describe('StatisticsCommand', () => {
  beforeAll(async () => {
    const { beforeAnyComposer } = getBeforeAnyComposer();

    bot.use(i18n);
    bot.use(stateMiddleware);
    bot.use(beforeAnyComposer);
    bot.use(mockChatSessionMiddleware);

    bot.command('statistics', statsCommand.middleware());

    ({ chats } = await prepareBot<GrammyContext>(bot));
    user = chats.newUser();
  }, 5000);

  beforeEach(() => {
    chats.clear();
    vi.clearAllMocks();
    mockIterateChatRecords.mockImplementation(batchesOf(mockChatSessions.slice(0, 2), mockChatSessions.slice(2)));
    // eslint-disable-next-line unicorn/no-useless-undefined
    mockAppendToSheet.mockResolvedValue(undefined);
  });

  describe('middleware', () => {
    describe('positive cases', () => {
      it('should reply with statistics messages', async () => {
        await sendStatistics();

        const methods = chats.outgoing.getMethods();

        expect(methods).toContain('sendChatAction');
        expect(methods.filter((method) => method === 'sendMessage')).toHaveLength(2);
      });

      it('should append the totals from all batches to the sheet', async () => {
        await sendStatistics();

        expect(mockAppendToSheet).toHaveBeenCalledTimes(1);
        const [row] = mockAppendToSheet.mock.calls[0] as [unknown[]];

        // date, total sessions, users, supergroups, groups, admin chats, member chats, removed, private, channels, 21 features
        expect(row.slice(1, 10)).toEqual([3, 101, 1, 1, 1, 1, 1, 1, 0]);
        expect(row).toHaveLength(31);
      });

      it('should handle empty chat sessions', async () => {
        mockIterateChatRecords.mockImplementation(batchesOf([]));

        await sendStatistics();

        expect(chats.outgoing.getMethods()).toContain('sendMessage');
      });

      it('should answer a second call while a run is in progress and start no second scan', async () => {
        let release: (() => void) | undefined;

        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });

        mockIterateChatRecords.mockImplementation(async function* iterate() {
          await gate;
          yield { records: mockChatSessions, scannedKeys: 3 };
        });

        await user.sendCommand('/statistics');
        await user.sendCommand('/statistics');

        expect(sentTexts()).toContain('Statistics are already being collected, please wait.');

        release?.();
        await statsCommand.currentRun;

        expect(mockIterateChatRecords).toHaveBeenCalledTimes(1);
        expect(statsCommand.currentRun).toBeNull();
      });
    });

    describe('negative cases', () => {
      it('should settle the run when the error replies fail too', async () => {
        const replySpy = vi.spyOn(StatisticsCommand.prototype, 'collectAndReply').mockRejectedValueOnce(new Error('Telegram down'));

        await user.sendCommand('/statistics');

        // Vitest fails the run on an unhandled rejection
        await statsCommand.currentRun;
        expect(statsCommand.currentRun).toBeNull();

        replySpy.mockRestore();
      });

      it('should report the error without sending chat sessions', async () => {
        mockIterateChatRecords.mockImplementation(async function* iterate() {
          yield* [];
          throw new Error('Redis error');
        });

        await sendStatistics();

        const methods = chats.outgoing.getMethods();

        expect(sentTexts()).toContain('Cannot get statistics');
        expect(methods.filter((method) => method === 'sendDocument').length).toBeLessThanOrEqual(2);
        expect(mockAppendToSheet).not.toHaveBeenCalled();
        expect(statsCommand.currentRun).toBeNull();
      });
    });
  });
});
