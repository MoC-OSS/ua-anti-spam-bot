/**
 * @module dynamic-storage.service
 * @description In-memory cache service that syncs detection datasets from Google Sheets.
 * Periodically refreshes swindler messages, bots, domains, cards, and other detection data.
 * Emits a `fetch` event after each refresh so dependent services can reinitialize.
 */

import { EventEmitter } from 'node:events';

import ms from 'ms';
import type TypedEmitter from 'typed-emitter';
import { optimizeText } from 'ukrainian-ml-optimizer';

import { GOOGLE_SHEETS_NAMES } from '@const/google-sheets.const';

import type { dataset } from '@dataset/dataset';

import { environmentConfig } from '@shared/config';

import { compactError } from '@utils/compact-error.util';
import { logger } from '@utils/logger.util';
import { removeDuplicates } from '@utils/remove-duplicates.util';

import type { GoogleService } from './google.service';
import type { SwindlersGoogleService } from './swindlers-google.service';

export interface FetchEvents {
  fetch: () => void;
}

export type LocalDataset = typeof dataset &
  Partial<{
    swindlers_bots: string[];
    swindlers_domains: string[];
    swindlers_cards: string[];
    swindlers_regex_sites: string[];
    counteroffensiveTriggers: (RegExp | string)[];
    nsfwMessages: string[];
  }>;

export class DynamicStorageService {
  private readonly REGEX_KEYWORD = 'REGEX:';

  swindlerMessages: string[] = [];

  swindlerBots: string[] = [];

  swindlerDomains: string[] = [];

  swindlerCards: string[] = [];

  swindlerRegexSites: string[] = [];

  notSwindlers: string[] = [];

  ukrainianLanguageResponses: string[] = [];

  counteroffensiveTriggers: (RegExp | string)[] = [];

  nsfwMessages: string[] = [];

  // @ts-expect-error
  fetchEmitter: TypedEmitter<FetchEvents>;

  /**
   * Initializes the dynamic storage with Google service clients and a local dataset fallback.
   * @param swindlersGoogleService - Google service for reading swindler detection data
   * @param googleService - general Google Sheets service for auxiliary sheet reads
   * @param localDataset - local dataset used as fallback when Google API is unavailable
   */
  constructor(
    private swindlersGoogleService: SwindlersGoogleService,
    private googleService: GoogleService,
    localDataset: LocalDataset,
  ) {
    this.swindlerMessages = [];
    this.swindlerBots = localDataset.swindlers_bots || [];
    this.swindlerDomains = localDataset.swindlers_domains || [];
    this.swindlerCards = localDataset.swindlers_cards || [];
    this.swindlerRegexSites = localDataset.swindlers_regex_sites || [];
    this.counteroffensiveTriggers = localDataset.counteroffensiveTriggers || [];
    this.nsfwMessages = localDataset.nsfwMessages || [];
    this.notSwindlers = [];
    // NOTE: replace this to EventTarget

    // @ts-expect-error
    // eslint-disable-next-line unicorn/prefer-event-target
    this.fetchEmitter = new EventEmitter() as TypedEmitter<FetchEvents>;
  }

  async init() {
    if (environmentConfig.DISABLE_GOOGLE_API) {
      logger.info('Disabling GOOGLE_API');

      return;
    }

    logger.info('Loading Storage Data from Google Sheets...');
    await this.updateStorage();

    setInterval(() => {
      this.updateStorage().catch((error) => {
        logger.error({ err: compactError(error) }, 'Cannot update swindlers on interval');
      });
    }, ms('1h'));
  }

  async updateStorage() {
    const cases = Promise.all([
      this.swindlersGoogleService.getTrainingPositives(true),
      this.swindlersGoogleService.getBots(),
      this.swindlersGoogleService.getDomains(),
      this.swindlersGoogleService.getNotSwindlers(),
      this.swindlersGoogleService.getCards(),
      this.swindlersGoogleService.getSiteRegex(),
      this.googleService.getSheet(environmentConfig.GOOGLE_SPREADSHEET_ID, GOOGLE_SHEETS_NAMES.UKRAINIAN_PHRASES, 'A4:A', true),
      this.googleService.getSheet(environmentConfig.GOOGLE_SPREADSHEET_ID, GOOGLE_SHEETS_NAMES.COUNTER_OFFENSIVE, 'A4:A', true),
      this.googleService.getSheet(environmentConfig.GOOGLE_SPREADSHEET_ID, GOOGLE_SHEETS_NAMES.NSFW, 'B3:B', true),
    ]);

    return cases.then(
      ([
        swindlerPositives,
        swindlerBots,
        swindlerDomains,
        notSwindlers,
        swindlerCards,
        swindlerRegexSites,
        ukrainianLanguageResponses,
        counteroffensiveTriggers,
        nsfwMessages,
      ]) => {
        this.swindlerMessages = removeDuplicates(swindlerPositives)
          .map((element) => optimizeText(element))
          .filter(Boolean);

        this.notSwindlers = removeDuplicates(notSwindlers);
        this.swindlerBots = removeDuplicates(swindlerBots).filter((item) => !this.notSwindlers.includes(item));
        this.swindlerDomains = removeDuplicates(swindlerDomains).filter((item) => !this.notSwindlers.includes(item));
        this.swindlerCards = removeDuplicates(swindlerCards);
        this.swindlerRegexSites = removeDuplicates(swindlerRegexSites);
        this.ukrainianLanguageResponses = ukrainianLanguageResponses;
        this.counteroffensiveTriggers = this.parseRegexItems(counteroffensiveTriggers);
        this.nsfwMessages = nsfwMessages;
        this.fetchEmitter.emit('fetch');
        logger.info({ time: new Date() }, 'got DynamicStorageService messages');
      },
    );
  }

  private parseRegexItems(strings: string[]): (RegExp | string)[] {
    return strings.map((string) => {
      const result: RegExp | string = string.startsWith(this.REGEX_KEYWORD)
        ? // eslint-disable-next-line security/detect-non-literal-regexp
          new RegExp(string.slice(this.REGEX_KEYWORD.length))
        : string;

      return result;
    });
  }
}
