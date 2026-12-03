package config

import (
	"slices"
	"testing"
)

func TestShortcuts(t *testing.T) {
	c := good()
	c.Scope = "/launch/"
	c.Description = "Details\r\nwith a second line"
	c.Categories = "News, entertainment, news"
	c.Shortcuts = []Shortcut{{Name: "Latest", Target: "/launch/latest page/"}}
	cfg, issues := Normalize(c, host)
	if len(issues) > 0 {
		t.Fatal(issues)
	}
	m := Build(cfg)
	if !slices.Equal(m.Categories, []string{"news", "entertainment"}) || m.Shortcuts[0].Target != "/launch/latest%20page/" {
		t.Fatal(m)
	}
	for _, u := range []string{"//external.test/launch/", "/launch-escape/", "/launch/%2e%2e/"} {
		c.Shortcuts[0].Target = u
		if _, issues := Normalize(c, host); !slices.Contains(issues, "shortcut_1") {
			t.Fatal(u, issues)
		}
	}
}
