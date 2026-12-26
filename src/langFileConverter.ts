import fs from 'node:fs';
import path from 'node:path';

import { parseDocument } from '@willbooster/yaml';

import { ErrorMessages, VARIABLE_REGEX } from './constants.js';
import type { BaseType } from './types.js';
import { FunctionType, ObjectType } from './types.js';
import { getMemberVarName, isObject, isString } from './utils.js';

export const LANG_FILE_EXTENSIONS = ['.json', '.yaml', '.yml'];

export function toLangObj(lang: string, langFilePath: string): unknown {
  const fileContent = fs.readFileSync(langFilePath, { encoding: 'utf8' });
  const langObj: unknown =
    path.extname(langFilePath) === '.json' ? JSON.parse(fileContent) : parseYamlCatalog(fileContent);
  validateLangObj(lang, langObj);
  return langObj;
}

function parseYamlCatalog(content: string): unknown {
  const document = parseDocument(content, { schema: 'core', merge: false, resolveKnownTags: false });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) throw problem;

  // The parser multiplies reference counts along a chain, so a shared dialog referencing
  // a shared label can exceed the default limit even in a catalog with only 50 screens.
  return document.toJS({ maxAliasCount: 10_000, mapAsMap: true, reviver: toTranslationObject });
}

function toTranslationObject(_key: unknown, value: unknown): unknown {
  if (!(value instanceof Map)) return value;
  const object: Record<string, unknown> = Object.fromEntries(value);
  if (Object.keys(object).length !== value.size) throw new Error('Duplicate translation key');
  return object;
}

export function toTypeObj(lang: string, langObj: unknown): BaseType {
  if (!isObject(langObj)) throw new Error(ErrorMessages.langFileNotObject(lang));
  return langObjToTypeObjRecursively(lang, langObj, '');
}

function validateLangObj(lang: string, langObj: unknown): void {
  if (!isObject(langObj)) throw new Error(ErrorMessages.langFileNotObject(lang));
  validateLangObjRecursively(lang, langObj, '');
}

function validateLangObjRecursively(lang: string, langObj: unknown, varName: string): void {
  if (isString(langObj)) {
    return;
  } else if (isObject(langObj)) {
    for (const [key, value] of Object.entries(langObj)) {
      const memberVarName = getMemberVarName(varName, key);
      validateLangObjRecursively(lang, value, memberVarName);
    }
  } else {
    throw new Error(ErrorMessages.varShouldStringOrObject(lang, varName));
  }
}

function langObjToTypeObjRecursively(lang: string, langObj: unknown, varName: string): BaseType {
  if (isString(langObj)) {
    const params: string[] = [];
    let match: RegExpExecArray | null | undefined;
    while ((match = VARIABLE_REGEX.exec(langObj))) {
      const param = match[1];
      if (param && !params.includes(param)) params.push(param);
    }
    return new FunctionType(params);
  } else if (isObject(langObj)) {
    const map: Record<string, BaseType> = {};
    for (const [key, value] of Object.entries(langObj)) {
      const memberVarName = getMemberVarName(varName, key);
      map[key] = langObjToTypeObjRecursively(lang, value, memberVarName);
    }
    return new ObjectType(map);
  } else {
    throw new Error(ErrorMessages.varShouldStringOrObject(lang, varName));
  }
}
