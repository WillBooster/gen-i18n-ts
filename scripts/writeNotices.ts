import { readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const distDirPath = path.join(import.meta.dirname, '..', 'dist');
const sourceMapPrefix = '//# sourceMappingURL=data:application/json;charset=utf-8;base64,';

const bundle = await readFile(path.join(distDirPath, 'index.js'), 'utf8');
const [, encodedMap, ...rest] = bundle.split(sourceMapPrefix);
if (!encodedMap || rest.length > 0) throw new Error('Expected exactly one inline source map in dist/index.js.');
const { sources } = JSON.parse(Buffer.from(encodedMap.trim(), 'base64').toString()) as { sources: string[] };

const packageDirPaths = new Set(
  sources.flatMap((source) => /^.*node_modules\/(?:@[^/]+\/)?[^/]+/u.exec(source)?.[0] ?? [])
);
if (packageDirPaths.size === 0) throw new Error('Expected dist/index.js to contain a bundled package.');
const sections = await Promise.all([...packageDirPaths].toSorted().map((dirPath) => createSection(dirPath)));
await writeFile(
  path.join(distDirPath, 'THIRD-PARTY-NOTICES.txt'),
  `dist/index.js contains code of the following packages.\n\n${sections.join(`\n${'='.repeat(100)}\n\n`)}`
);

/** The texts that the license of a bundled package requires a copy of its code to carry. */
async function createSection(relativeDirPath: string): Promise<string> {
  const dirPath = path.resolve(distDirPath, relativeDirPath);
  const { name, version } = JSON.parse(await readFile(path.join(dirPath, 'package.json'), 'utf8')) as {
    name: string;
    version: string;
  };
  const allFileNames = await readdir(dirPath);
  const fileNames = allFileNames.filter((fileName) => /^(?:licen[cs]e|copying|notice)/iu.test(fileName)).toSorted();
  if (!fileNames.some((fileName) => !/^notice/iu.test(fileName))) {
    throw new Error(`${name}@${version} is bundled but contains no license file.`);
  }
  const texts = await Promise.all(fileNames.map((fileName) => readFile(path.join(dirPath, fileName), 'utf8')));
  return `${name} ${version}\n\n${texts.map((text) => text.trim()).join('\n\n')}\n`;
}
