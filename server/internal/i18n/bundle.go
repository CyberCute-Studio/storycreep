package i18n

import (
	"bytes"
	"cmp"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"maps"
	"slices"
	"strings"
	"sync"
	"unicode/utf8"

	"golang.org/x/text/language"
)

// catalogs are the server's catalogs, one per locale, named after it, as
// en.json.
//
//go:embed catalog/*.json
var catalogs embed.FS

// Default returns the bundle of the server's own catalogs. It panics if they
// are invalid, which a test rules out.
var Default = sync.OnceValue(func() *Bundle {
	sub, err := fs.Sub(catalogs, "catalog")
	if err != nil {
		panic(err)
	}
	b, err := Load(sub)
	if err != nil {
		panic("i18n: the server's catalogs are invalid: " + err.Error())
	}
	return b
})

// Bundle is a set of catalogs, one per locale, of which the source locale's
// has every message.
type Bundle struct {
	// locales are the locales that have a catalog, the source locale first.
	locales    []language.Tag
	catalogs   map[language.Tag]map[string]*compiled
	localizers map[language.Tag]*Localizer
}

// compiled is a message of a catalog, parsed.
type compiled struct {
	source string
	nodes  []node
	// invalid is set for a message that is empty or does not parse, which
	// Load reports, and which then has no nodes.
	invalid bool
}

// Load reads the catalogs in fsys: a file named after each locale's BCP 47
// tag, as en.json or cs.json, that holds a JSON object of messages by key,
// with the keys in any order. The source locale's catalog must have every key
// that another catalog has, and a message in another catalog must use
// exactly the arguments that the key's source message uses, by their names:
// how it uses each, as a plural where the source has a plain argument, is
// not checked. A message that is empty in another catalog is missing there.
// Load reports every problem it finds, each with its file and key.
func Load(fsys fs.FS) (*Bundle, error) {
	files, err := fs.Glob(fsys, "*.json")
	if err != nil {
		return nil, err
	}
	b := &Bundle{catalogs: map[language.Tag]map[string]*compiled{}, localizers: map[language.Tag]*Localizer{}}
	var problems []error
	for _, file := range files {
		name := strings.TrimSuffix(file, ".json")
		tag, err := language.Parse(name)
		if err != nil || tag.String() != name {
			problems = append(problems, fmt.Errorf("%s: the name is not a locale's BCP 47 tag, such as en or cs", file))
			continue
		}
		src, err := fs.ReadFile(fsys, file)
		if err != nil {
			return nil, err
		}
		messages, err := ReadCatalog(src)
		if err != nil {
			problems = append(problems, fmt.Errorf("%s: %w", file, err))
			continue
		}
		catalog := map[string]*compiled{}
		for _, key := range slices.Sorted(maps.Keys(messages)) {
			msg := messages[key]
			if msg == "" && tag != Source {
				continue
			}
			nodes, err := parseMessage(msg)
			if err == nil && msg == "" {
				err = errors.New("the message is empty")
			}
			if err != nil {
				// The key stays, so that a translation of it is not also
				// reported as a key that the source catalog lacks.
				problems = append(problems, fmt.Errorf("%s: %s: %w", file, key, err))
			}
			catalog[key] = &compiled{source: msg, nodes: nodes, invalid: err != nil}
		}
		b.catalogs[tag] = catalog
		b.locales = append(b.locales, tag)
	}
	source, ok := b.catalogs[Source]
	if !ok {
		problems = append(problems, fmt.Errorf("there is no catalog of the source locale, %s.json", Source))
	}
	for _, tag := range b.locales {
		if tag == Source || !ok {
			continue
		}
		for _, key := range slices.Sorted(maps.Keys(b.catalogs[tag])) {
			src := source[key]
			if src == nil {
				problems = append(problems, fmt.Errorf("%s.json: %s: the source catalog, %s.json, has no such key",
					tag, key, Source))
				continue
			}
			if src.invalid || b.catalogs[tag][key].invalid {
				// Its problem is reported already, and without the arguments
				// of the message that does not parse, every argument of the
				// other would be reported too.
				continue
			}
			used, allowed := map[string]bool{}, map[string]bool{}
			arguments(b.catalogs[tag][key].nodes, used)
			arguments(src.nodes, allowed)
			for _, arg := range slices.Sorted(maps.Keys(used)) {
				if !allowed[arg] {
					problems = append(problems, fmt.Errorf("%s.json: %s: the argument %s is not in the source message",
						tag, key, arg))
				}
			}
			// A translation that drops an argument, as an email's {url},
			// says less than its source: the email would have no link.
			for _, arg := range slices.Sorted(maps.Keys(allowed)) {
				if !used[arg] {
					problems = append(problems, fmt.Errorf("%s.json: %s: the argument %s of the source message is not in the translation",
						tag, key, arg))
				}
			}
		}
	}
	if err := errors.Join(problems...); err != nil {
		return nil, err
	}
	// The source locale first, and then by tag, so that Match prefers it, as
	// matchLocale in web/shared does.
	slices.SortFunc(b.locales, func(x, y language.Tag) int {
		switch {
		case x == Source:
			return -1
		case y == Source:
			return 1
		}
		return strings.Compare(x.String(), y.String())
	})
	for _, tag := range b.locales {
		b.localizers[tag] = &Localizer{bundle: b, locale: newLocale(tag)}
	}
	return b, nil
}

// ReadCatalog reads a catalog's JSON: an object whose values are strings, with
// no key twice. It does not parse the messages.
func ReadCatalog(src []byte) (map[string]string, error) {
	if !utf8.Valid(src) {
		return nil, errors.New("the file is not UTF-8")
	}
	dec := json.NewDecoder(bytes.NewReader(src))
	if t, err := dec.Token(); err != nil || t != json.Delim('{') {
		return nil, errors.New("the file is not a JSON object of messages by key")
	}
	messages := map[string]string{}
	for dec.More() {
		t, err := dec.Token()
		if err != nil {
			return nil, err
		}
		key := t.(string) // an object's keys are strings
		var msg any
		if err := dec.Decode(&msg); err != nil {
			return nil, err
		}
		s, ok := msg.(string)
		if !ok {
			return nil, fmt.Errorf("%s: the message is not a string", key)
		}
		if _, dup := messages[key]; dup {
			return nil, fmt.Errorf("%s: the key is in the file twice", key)
		}
		if key == "" {
			return nil, errors.New("a key is empty")
		}
		messages[key] = s
	}
	if _, err := dec.Token(); err != nil {
		return nil, err
	}
	if _, err := dec.Token(); err != io.EOF {
		return nil, errors.New("the file has more than one JSON value")
	}
	return messages, nil
}

// Locales returns the locales that have a catalog, the source locale first.
func (b *Bundle) Locales() []language.Tag {
	return slices.Clone(b.locales)
}

// Localizer returns the localizer of the locale that tag matches, or of the
// source locale if tag matches none.
func (b *Bundle) Localizer(tag language.Tag) *Localizer {
	if l := b.localizer(tag); l != nil {
		// A locale with a catalog, as Negotiate returns, matches itself.
		return l
	}
	if m, ok := b.Match(tag); ok {
		tag = m
	} else {
		tag = Source
	}
	return b.localizer(tag)
}

func (b *Bundle) localizer(tag language.Tag) *Localizer {
	return b.localizers[tag]
}

// lookup returns the message key in the locale tag, or in the source locale
// if tag's catalog lacks it, with the locale it is in, or nil if no catalog
// has it.
func (b *Bundle) lookup(tag language.Tag, key string) (*compiled, language.Tag) {
	if m := b.catalogs[tag][key]; m != nil {
		return m, tag
	}
	return b.catalogs[Source][key], Source
}

// Match returns the locale with a catalog that tag asks for, as matchLocale
// in web/shared does, so that the API and the web app pick the same one: the
// locale that is tag, once both have their likely script and region filled
// in, such as en-GB for en-GB and en for en-US, or else the first locale, the
// source locale first, of tag's language in tag's script, such as en for
// en-AU, but not zh-Hans for zh-Hant. It reports false if no locale matches,
// as for sk, which only resembles cs, or for und.
func (b *Bundle) Match(tag language.Tag) (language.Tag, bool) {
	// A tag that names no language, script, region, or variant, such as und
	// or und-u-nu-arab, asks for none, as matchLocale reads its baseName.
	base, script, region := tag.Raw()
	if name, _ := language.Compose(base, script, region, tag.Variants()); name == language.Und {
		return language.Und, false
	}
	want := maximize(tag)
	for _, l := range b.locales {
		if maximize(l) == want {
			return l, true
		}
	}
	for _, l := range b.locales {
		if m := maximize(l); m.base == want.base && m.script == want.script {
			return l, true
		}
	}
	return language.Und, false
}

// MatchString is Match for v, a BCP 47 tag as a request names a locale, as a
// workspace's default locale or an account's preferred one: it reports false
// for a v that is not a tag, too.
func (b *Bundle) MatchString(v string) (language.Tag, bool) {
	tag, err := language.Parse(v)
	if err != nil {
		return language.Und, false
	}
	return b.Match(tag)
}

// UnmatchedProblem says what is wrong with a locale of a request that
// MatchString reports false for, as the message of the field's error: that
// it is not one that the server has a catalog for, and which those are.
func (b *Bundle) UnmatchedProblem() string {
	names := make([]string, len(b.locales))
	for i, l := range b.locales {
		names[i] = l.String()
	}
	return "is not a locale that the server has a catalog for: " + strings.Join(names, ", ")
}

// likely is a tag with its likely script and region filled in, as
// Intl.Locale's maximize fills them in, from CLDR's likely subtags.
type likely struct {
	base     language.Base
	script   language.Script
	region   language.Region
	variants string
}

func maximize(tag language.Tag) likely {
	base, _ := tag.Base()
	script, _ := tag.Script()
	region, _ := tag.Region()
	var variants []string
	for _, v := range tag.Variants() {
		variants = append(variants, v.String())
	}
	return likely{base, script, region, strings.Join(variants, "-")}
}

// Negotiate returns the locale of a request (PRD FR-I18N-02): the first that
// matches a catalog of preference, the user's preferred locale as a BCP 47
// tag; acceptLanguage, the request's Accept-Language header, by quality; and
// instanceDefault; or else the source locale. A tag that is invalid or that
// no catalog matches is skipped, so an unknown locale falls back without an
// error, and so is an entry of acceptLanguage that is not valid, such as one
// with an unknown language or a malformed quality, rather than the whole
// header. Only the first maxAcceptLanguages entries of acceptLanguage are
// read.
func (b *Bundle) Negotiate(preference, acceptLanguage string, instanceDefault language.Tag) language.Tag {
	if preference != "" {
		if tag, err := language.Parse(preference); err == nil {
			if m, ok := b.Match(tag); ok {
				return m
			}
		}
	}
	for _, tag := range acceptLanguages(acceptLanguage) {
		if m, ok := b.Match(tag); ok {
			return m
		}
	}
	if m, ok := b.Match(instanceDefault); ok {
		return m
	}
	return Source
}

// maxAcceptLanguages is how many entries of an Accept-Language header
// Negotiate reads, so that a long header costs a request little. A browser
// sends a few.
const maxAcceptLanguages = 32

// acceptLanguages returns the tags of an Accept-Language header whose quality
// is above zero, the highest quality first, and in the header's order among
// those of the same quality. It skips an entry that is not valid, where
// x/text's ParseAcceptLanguage, given the whole header, would return no tags
// at all, and reads only the first maxAcceptLanguages entries.
func acceptLanguages(header string) []language.Tag {
	type accepted struct {
		tag language.Tag
		q   float32
	}
	var entries []accepted
	for n := 0; header != "" && n < maxAcceptLanguages; n++ {
		var entry string
		entry, header, _ = strings.Cut(header, ",")
		tags, qs, err := language.ParseAcceptLanguage(entry)
		if err != nil || len(tags) != 1 || qs[0] <= 0 {
			continue
		}
		entries = append(entries, accepted{tags[0], qs[0]})
	}
	slices.SortStableFunc(entries, func(x, y accepted) int { return cmp.Compare(y.q, x.q) })
	tags := make([]language.Tag, len(entries))
	for i, e := range entries {
		tags[i] = e.tag
	}
	return tags
}
