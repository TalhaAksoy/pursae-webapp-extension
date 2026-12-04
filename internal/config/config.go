package config

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/url"
	"path"
	"regexp"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"
)

const Schema = 1
const MobileLimit = 5
const DesktopLimit = 8
const ShortcutLimit = 4

type Shortcut struct {
	Name        string `json:"name"`
	Description string `json:"description,omitempty"`
	Target      string `json:"url"`
}

type Image struct {
	Src    string `json:"src"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Label  string `json:"label,omitempty"`
}
type Config struct {
	ID                      string `json:"id"`
	Name                    string `json:"name"`
	ShortName               string `json:"short_name"`
	Description             string `json:"description,omitempty"`
	Start                   string `json:"start_url"`
	Scope                   string `json:"scope"`
	Display                 string `json:"display"`
	Orientation             string `json:"orientation"`
	Theme                   string `json:"theme_color"`
	Background              string `json:"background_color"`
	Lang                    string `json:"lang"`
	Dir                     string `json:"dir"`
	InstallLabel            string `json:"install_label,omitempty"`
	Icon192, Icon512, Apple Image
	Mobile                  []Image    `json:"mobile,omitempty"`
	Desktop                 []Image    `json:"desktop,omitempty"`
	Categories              string     `json:"categories_input,omitempty"`
	Shortcuts               []Shortcut `json:"shortcuts,omitempty"`
}
type State struct {
	Schema      int     `json:"schema"`
	InlineMedia bool    `json:"inline_media,omitempty"`
	Draft       Config  `json:"draft"`
	Live        *Config `json:"live,omitempty"`
	Identity    string  `json:"identity,omitempty"`
	Updated     string  `json:"updated,omitempty"`
}

var color = regexp.MustCompile(`^#[0-9a-fA-F]{6}$`)

// mediaVersion is the value pattern of the only query parameter an uploads URL
// may carry. Pursae's Media Library appends ?v=<file version> when a file was
// replaced under the same name (internal/server/media.go uploadURL), and the
// version is a base-36 millisecond timestamp (internal/server/media_replace.go
// newMediaVersion). The pattern is deliberately wider than base 36 but still
// narrow: letters, digits, dot, underscore and dash only, never empty.
var mediaVersion = regexp.MustCompile(`^[A-Za-z0-9._-]{1,40}$`)
var language = regexp.MustCompile(`^[a-zA-Z]{2,8}(-[a-zA-Z0-9]{1,8}){0,4}$`)
var segment = regexp.MustCompile(`^[\pL\pN._~@ -]+$`)
var category = regexp.MustCompile(`^[a-z][a-z0-9-]{0,31}$`)

func CategoryList(s string) []string {
	if strings.TrimSpace(s) == "" {
		return nil
	}
	values := []string{}
	for _, item := range strings.Split(s, ",") {
		item = strings.ToLower(strings.TrimSpace(item))
		if !in(item, values...) {
			values = append(values, item)
		}
	}
	return values
}

func Description(s string) bool {
	return Text(strings.ReplaceAll(strings.ReplaceAll(s, "\r\n", "\n"), "\n", " "), 1000)
}

func Text(s string, max int) bool {
	return utf8.ValidString(s) && utf8.RuneCountInString(s) <= max && !strings.ContainsFunc(s, unicode.IsControl)
}
func Internal(s string) bool {
	if len(s) == 0 || len(s) > 512 || s[0] != '/' || strings.HasPrefix(s, "//") {
		return false
	}
	for _, p := range strings.Split(strings.Trim(s, "/"), "/") {
		if s == "/" {
			break
		}
		if p == "." || p == ".." || !segment.MatchString(p) || strings.TrimSpace(p) != p {
			return false
		}
	}
	return !strings.Contains(s, "//")
}

// uploadQuery accepts no query at all, or exactly one media version parameter
// (v) with a strict value. It works on the raw query, so an encoded parameter
// name or value is rejected instead of being decoded into something valid.
func uploadQuery(u *url.URL) (string, bool) {
	if u.RawQuery == "" {
		return "", !u.ForceQuery
	}
	key, value, found := strings.Cut(u.RawQuery, "=")
	if !found || key != "v" || !mediaVersion.MatchString(value) {
		return "", false
	}
	return "v=" + value, true
}

func Upload(raw, home string) (string, error) {
	u, err := url.Parse(raw)
	if err != nil || u.User != nil || u.Fragment != "" || strings.HasPrefix(raw, "//") {
		return "", errors.New("invalid_image_url")
	}
	query, ok := uploadQuery(u)
	if !ok {
		return "", errors.New("invalid_image_url")
	}
	root, err := url.Parse(home)
	if err != nil || root.Host == "" || (root.Scheme != "https" && root.Scheme != "http") || root.User != nil {
		return "", errors.New("invalid_site_url")
	}
	if u.IsAbs() && (u.Scheme != root.Scheme || !strings.EqualFold(u.Host, root.Host)) {
		return "", errors.New("invalid_image_origin")
	}
	if !Internal(u.Path) || !strings.HasPrefix(u.Path, strings.TrimRight(root.Path, "/")+"/wp-content/uploads/") || MIME(u.Path) == "" || strings.Contains(strings.ToLower(u.EscapedPath()), "%2f") {
		return "", errors.New("invalid_image_url")
	}
	// A Media Library filename never needs whitespace or a control character:
	// Pursae's importer replaces them, and a browser parser would silently strip
	// a raw tab or newline. Rejecting the decoded path here means the JavaScript
	// validator (assets/js/media-url.js) can agree exactly and nothing is
	// normalized behind the administrator's back.
	if strings.ContainsFunc(u.Path, func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }) {
		return "", errors.New("invalid_image_url")
	}
	// The file version is kept: dropping it would point at a different version
	// of the file, and a signed or unknown parameter is never forwarded.
	out := &url.URL{Path: u.Path}
	if query == "" {
		return out.EscapedPath(), nil
	}
	return out.EscapedPath() + "?" + query, nil
}
func MIME(src string) string {
	if i := strings.IndexAny(src, "?#"); i >= 0 {
		src = src[:i] // a media version query is not part of the extension
	}
	switch strings.ToLower(path.Ext(src)) {
	case ".png":
		return "image/png"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	}
	return ""
}
func in(s string, v ...string) bool {
	for _, x := range v {
		if s == x {
			return true
		}
	}
	return false
}
func Normalize(c Config, home string) (Config, []string) {
	var es []string
	if !Text(c.Name, 120) || strings.TrimSpace(c.Name) == "" {
		es = append(es, "name")
	}
	if !Text(c.ShortName, 32) || strings.TrimSpace(c.ShortName) == "" {
		es = append(es, "short_name")
	}
	if !Description(c.Description) {
		es = append(es, "description")
	}
	if !Text(c.InstallLabel, 80) {
		es = append(es, "install_label")
	}
	if !language.MatchString(c.Lang) || !in(c.Dir, "ltr", "rtl", "auto") {
		es = append(es, "language")
	}
	site, err := url.Parse(home)
	prefix := "/"
	if err == nil && site.Path != "" {
		prefix = strings.TrimRight(site.Path, "/") + "/"
	}
	if !Internal(c.ID) || !Internal(c.Start) || !Internal(c.Scope) || !strings.HasSuffix(c.Scope, "/") || !strings.HasPrefix(c.Scope, prefix) || !strings.HasPrefix(c.Start, c.Scope) || !strings.HasPrefix(c.ID, prefix) {
		es = append(es, "paths")
	}
	if !in(c.Display, "standalone", "minimal-ui", "fullscreen", "browser") || !in(c.Orientation, "any", "natural", "portrait", "landscape", "portrait-primary", "portrait-secondary", "landscape-primary", "landscape-secondary") || !color.MatchString(c.Theme) || !color.MatchString(c.Background) {
		es = append(es, "appearance")
	}
	categories := CategoryList(c.Categories)
	if len(categories) > 10 {
		es = append(es, "categories")
	} else {
		for _, cat := range categories {
			if !category.MatchString(cat) {
				es = append(es, "categories")
				break
			}
		}
	}
	if len(c.Shortcuts) > ShortcutLimit {
		es = append(es, "shortcuts")
	} else {
		valid := make([]Shortcut, 0, len(c.Shortcuts))
		for i, sc := range c.Shortcuts {
			if sc == (Shortcut{}) {
				continue
			}
			if !Text(sc.Name, 64) || strings.TrimSpace(sc.Name) == "" || !Text(sc.Description, 160) || !Internal(sc.Target) || !strings.HasPrefix(sc.Target, c.Scope) {
				es = append(es, fmt.Sprintf("shortcut_%d", i+1))
				continue
			}
			valid = append(valid, sc)
		}
		c.Shortcuts = valid
	}
	for _, icon := range []struct {
		im       *Image
		size     int
		optional bool
		key      string
	}{{&c.Icon192, 192, false, "icon192"}, {&c.Icon512, 512, false, "icon512"}, {&c.Apple, 180, true, "apple"}} {
		if icon.optional && icon.im.Src == "" {
			continue
		}
		normalized, err := Upload(icon.im.Src, home)
		if err != nil || MIME(normalized) != "image/png" || (icon.im.Width != 0 || icon.im.Height != 0) && (icon.im.Width != icon.size || icon.im.Height != icon.size) {
			es = append(es, icon.key)
			continue
		}
		*icon.im = Image{Src: normalized, Width: icon.size, Height: icon.size}
	}
	for _, group := range []struct {
		items *[]Image
		max   int
		key   string
	}{{&c.Mobile, MobileLimit, "mobile"}, {&c.Desktop, DesktopLimit, "desktop"}} {
		src := *group.items
		if len(src) > group.max {
			es = append(es, group.key)
			continue
		}
		cleaned := make([]Image, 0, len(src))
		for index, i := range src {
			if i.Src == "" && i.Width == 0 && i.Height == 0 && i.Label == "" {
				continue
			}
			u, err := Upload(i.Src, home)
			reason := ""
			switch {
			case err != nil:
				reason = "file"
			case !Text(i.Label, 100):
				reason = "label"
			case i.Width < 320 || i.Width > 3840 || i.Height < 320 || i.Height > 3840:
				reason = "size"
			case i.Width*10 > i.Height*23 || i.Height*10 > i.Width*23:
				reason = "ratio"
			case len(cleaned) > 0 && cleaned[0].Width*i.Height != cleaned[0].Height*i.Width:
				reason = "group_ratio"
			}
			if reason != "" {
				es = append(es, fmt.Sprintf("%s_%d:%s", group.key, index+1, reason))
				continue
			}
			i.Src = u
			cleaned = append(cleaned, i)
		}
		*group.items = cleaned
	}
	return c, es
}

type Resource struct {
	Src        string `json:"src"`
	Sizes      string `json:"sizes"`
	Type       string `json:"type"`
	Purpose    string `json:"purpose,omitempty"`
	FormFactor string `json:"form_factor,omitempty"`
	Label      string `json:"label,omitempty"`
}
type Manifest struct {
	ID            string     `json:"id"`
	Name          string     `json:"name"`
	ShortName     string     `json:"short_name"`
	Description   string     `json:"description,omitempty"`
	StartURL      string     `json:"start_url"`
	Scope         string     `json:"scope"`
	Display       string     `json:"display"`
	Orientation   string     `json:"orientation"`
	Theme         string     `json:"theme_color"`
	Background    string     `json:"background_color"`
	Lang          string     `json:"lang"`
	Dir           string     `json:"dir"`
	Icons         []Resource `json:"icons"`
	Screenshots   []Resource `json:"screenshots,omitempty"`
	PreferRelated bool       `json:"prefer_related_applications"`
	Categories    []string   `json:"categories,omitempty"`
	Shortcuts     []Shortcut `json:"shortcuts,omitempty"`
}

func Build(c Config) Manifest {
	esc := func(s string) string { return (&url.URL{Path: s}).EscapedPath() }
	m := Manifest{ID: esc(c.ID), Name: c.Name, ShortName: c.ShortName, Description: c.Description, StartURL: esc(c.Start), Scope: esc(c.Scope), Display: c.Display, Orientation: c.Orientation, Theme: c.Theme, Background: c.Background, Lang: c.Lang, Dir: c.Dir}
	res := func(i Image) Resource {
		return Resource{Src: i.Src, Sizes: strconv.Itoa(i.Width) + "x" + strconv.Itoa(i.Height), Type: MIME(i.Src), Label: i.Label}
	}
	for _, i := range []Image{c.Icon192, c.Icon512} {
		r := res(i)
		r.Purpose = "any"
		m.Icons = append(m.Icons, r)
	}
	for _, g := range []struct {
		items []Image
		kind  string
	}{{c.Mobile, "narrow"}, {c.Desktop, "wide"}} {
		for _, i := range g.items {
			r := res(i)
			r.FormFactor = g.kind
			m.Screenshots = append(m.Screenshots, r)
		}
	}
	m.Categories = CategoryList(c.Categories)
	for _, sc := range c.Shortcuts {
		sc.Target = esc(sc.Target)
		m.Shortcuts = append(m.Shortcuts, sc)
	}
	return m
}
func Decode(raw string) (State, error) {
	var s State
	if len(raw) > 96000 {
		return s, errors.New("invalid configuration size")
	}
	if err := json.Unmarshal([]byte(raw), &s); err != nil {
		return s, err
	}
	if s.Schema != Schema {
		return s, errors.New("unsupported schema")
	}
	return s, nil
}

// mailAddress is the strict address pattern for a mailto: support link: one
// address, no display name, no query parameters and no header injection.
var mailAddress = regexp.MustCompile(`^[A-Za-z0-9.!#$%&'*+/=?^_` + "`" + `{|}~-]+@[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$`)

// SupportURL reports whether raw is a safe support/contact link for the landing
// page: empty (no link), an https URL, an absolute same-origin URL, a
// same-origin path, or a mailto: with one strict address. javascript:, data:,
// protocol-relative URLs, userinfo and control characters are refused.
func SupportURL(raw, home string) bool {
	if raw == "" {
		return true
	}
	if len(raw) > 512 || !Text(raw, 512) || strings.HasPrefix(raw, "//") {
		return false
	}
	if strings.HasPrefix(strings.ToLower(raw), "mailto:") {
		address := raw[len("mailto:"):]
		return !strings.ContainsAny(address, "?#&;") && mailAddress.MatchString(address)
	}
	parsed, err := url.Parse(raw)
	if err != nil || parsed.User != nil {
		return false
	}
	switch parsed.Scheme {
	case "":
		return Internal(raw)
	case "https":
		return parsed.Host != "" && !strings.Contains(raw, "\\")
	case "http":
		// Plain http is accepted only for the site's own origin (a local or
		// staging site); an external plain-http link is refused.
		root, err := url.Parse(home)
		if err != nil || root.Host == "" || root.Scheme != "http" {
			return false
		}
		return strings.EqualFold(parsed.Host, root.Host)
	default:
		return false
	}
}
