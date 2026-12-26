import fs from 'node:fs';
import path from 'node:path';

import { type Document, isAlias, isMap, isScalar, parseDocument, type ScalarTag, visit } from '@willbooster/yaml';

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
  const document = parseDocument(content, {
    schema: 'core',
    merge: false,
    resolveKnownTags: false,
    customTags(tags) {
      const core = tags.filter((tag): tag is ScalarTag => typeof tag !== 'string' && !tag.collection);
      return [
        ...tags,
        explicitNumberTag(core, 'float', /^[-+]?\d+$/u),
        explicitNumberTag(core, 'int', /^[-+]?0(?:b[01]+|o[0-7]+|x[\da-fA-F]+)$/u),
      ];
    },
  });
  const problem = document.errors[0] ?? document.warnings[0];
  if (problem) throw problem;

  validateYamlKeys(document);

  // Count expanded nodes, not the product of unrelated references to a common label.
  let remaining = Math.max(100_000, content.length);
  return document.toJS({
    mapAsMap: true,
    maxAliasCount: -1,
    reviver(_key, value: unknown) {
      if (--remaining < 0) throw new Error('Excessive translation catalog expansion');
      return value instanceof Map ? Object.fromEntries(value) : value;
    },
  });
}

// Permit explicit !!float 5 and !!int 0b10 keys without changing the meaning of untagged strings.
function explicitNumberTag(core: ScalarTag[], kind: string, extra: RegExp): ScalarTag {
  const tag = `tag:yaml.org,2002:${kind}`;
  return {
    tag,
    resolve(value, onError, options) {
      const rule = core.find((t) => t.tag === tag && t.test?.test(value));
      if (rule) return rule.resolve(value, onError, options);
      if (!extra.test(value)) return onError(`Invalid ${kind}: ${value}`);
      return (value.startsWith('-') ? -1 : 1) * Number(value.replace(/^[-+]/u, ''));
    },
  };
}

function validateYamlKeys(document: Document): void {
  const anchors = new Map<string, unknown>();
  const keys = new Map<object, Set<string>>();
  visit(document, {
    Node(key, node, path) {
      // A later anchor may reuse a name. Resolve each key with the anchors seen so far.
      if (node.anchor) anchors.set(node.anchor, node);
      if (key !== 'key') return;
      const mapping = path.at(-2);
      const scalar = isAlias(node) ? anchors.get(node.source) : node;
      if (!isMap(mapping) || !isScalar(scalar)) throw new Error('Expected a scalar translation key');
      const name = String(scalar.value);
      const names = keys.get(mapping) ?? new Set<string>();
      if (names.has(name)) throw new Error(`Duplicate translation key: ${name}`);
      names.add(name);
      keys.set(mapping, names);
    },
  });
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
