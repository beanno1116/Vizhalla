// Turns the coverage that "dotnet test" collected into a table.
// Usage: node tests/coverage.mjs <results folder> [README to put it in]
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const [folder, readme] = process.argv.slice(2);
const file = readdirSync(folder, { recursive: true }).find(name => name.endsWith('coverage.cobertura.xml'));
if (!file) throw new Error(`There is no coverage.cobertura.xml in ${folder}.`);
const xml = readFileSync(join(folder, file), 'utf8');

const percent = rate => `${Math.floor(rate * 100)}%`;
const row = (name, tag) => {
  const rate = kind => {
    const value = Number(new RegExp(`\\s${kind}-rate="([^"]+)"`).exec(tag)?.[1] ?? NaN);
    if (Number.isNaN(value)) throw new Error(`The coverage of ${name} can't be read.`);
    return percent(value);
  };
  return `| ${name} | ${rate('line')} | ${rate('branch')} |`;
};
const packages = [...xml.matchAll(/<package\s[^>]*>/g)].map(([tag]) => [/\sname="([^"]+)"/.exec(tag)[1], tag]).sort(([a], [b]) => a < b ? -1 : 1);
const table = ['| C# code | Lines tested | Branches tested |', '| --- | --- | --- |',
  ...packages.map(([name, tag]) => row(`\`${name}\``, tag)),
  row('**All**', /<coverage\s[^>]*>/.exec(xml)[0])];

if (!readme) console.log(table.join('\n'));
else {
  const text = readFileSync(readme, 'utf8');
  const newLine = text.includes('\r\n') ? '\r\n' : '\n';
  const place = /(<!-- coverage -->)[^]*?(<!-- \/coverage -->)/;
  if (!place.test(text)) throw new Error(`${readme} has no <!-- coverage --> and <!-- /coverage -->.`);
  writeFileSync(readme, text.replace(place, (_, start, end) => [start, '', ...table, '', end].join(newLine)));
}
