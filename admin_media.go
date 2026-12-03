package main

import (
	"fmt"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
)

// The old settings page stored only URLs. Preserve those URLs and any draft
// screenshot dimensions without changing a published snapshot on upgrade.
func migrateMedia(s *config.State) {
	old := func(key string) string { return option("plugin_pursae_web_app_" + key) }
	for _, item := range []struct {
		k     string
		image *config.Image
	}{{"icon192", &s.Draft.Icon192}, {"icon512", &s.Draft.Icon512}, {"apple", &s.Draft.Apple}} {
		if item.image.Src == "" {
			item.image.Src = old(item.k)
		}
	}
	for _, g := range []struct {
		k    string
		n    int
		list *[]config.Image
	}{{"mobile", config.MobileLimit, &s.Draft.Mobile}, {"desktop", config.DesktopLimit, &s.Draft.Desktop}} {
		out := make([]config.Image, 0, g.n)
		for i := 0; i < g.n; i++ {
			var m config.Image
			if i < len(*g.list) {
				m = (*g.list)[i]
			}
			if m.Src == "" {
				m.Src = old(mediaName(g.k, i+1))
			}
			if m.Src != "" {
				out = append(out, m)
			}
		}
		*g.list = out
	}
	s.InlineMedia = true
}

func checkDraftMedia(c config.Config, step int) []string {
	var issues []string
	if step != 2 && step != 3 {
		return nil
	}
	site := home()
	check := func(id string, image config.Image) {
		if image.Src != "" {
			if _, err := config.Upload(image.Src, site); err != nil {
				issues = append(issues, id)
			}
		}
	}
	if step == 2 {
		check("icon192", c.Icon192)
		check("icon512", c.Icon512)
		check("apple", c.Apple)
	}
	if step == 3 {
		for i, img := range c.Mobile {
			check(mediaName("mobile", i+1), img)
		}
		for i, img := range c.Desktop {
			check(mediaName("desktop", i+1), img)
		}
	}
	return issues
}

func colorControl(id, label, value string) string {
	fallback := "#181818"
	if id == "background" {
		fallback = "#ffffff"
	}
	return `<div class="pwa-color-card"><label for="pwa_` + id + `">` + esc(label) + `</label><div class="pwa-color-row" data-reset="` + fallback + `"><input type="color" id="pwa_` + id + `" name="` + id + `" value="` + esc(safeColor(value, fallback)) + `"><input type="text" class="pwa-hex" aria-label="` + esc(label+" HEX") + `" maxlength="7" value="` + esc(strings.ToUpper(safeColor(value, fallback))) + `"><button type="button" class="button pwa-reset-color" aria-label="` + esc(label) + `" hidden>↺</button></div></div>`
}

func mediaHint(l func(string, string) string) string {
	return `<p class="pwa-alert pwa-enhance-hint">` + esc(l("To enable uploads, use JavaScript and grant this plugin the admin:scripts permission. Saved images are not affected.", "Yükleme için JavaScript’i açın ve eklentiye admin:scripts izni verin. Kaydedilmiş görseller etkilenmez.")) + `</p>`
}

func mediaCard(id, title string, icon int, img config.Image, l func(string, string) string) string {
	var b strings.Builder
	b.WriteString(`<div class="pwa-media-card" data-icon="` + strconv.Itoa(icon) + `"><h4>` + esc(title) + `</h4>`)
	src := ""
	if img.Src != "" {
		src, _ = config.Upload(img.Src, home())
	}
	hidden := ""
	if src == "" {
		hidden = ` hidden`
	}
	if icon == 0 {
		b.WriteString(`<button type="button" class="pwa-media-preview" aria-label="` + esc(l("Enlarge screenshot", "Ekran görüntüsünü büyüt")) + `"` + hidden + `>`)
	} else {
		b.WriteString(`<div class="pwa-media-preview"` + hidden + `>`)
	}
	if src != "" {
		b.WriteString(`<img loading="lazy" alt="" src="` + esc(src) + `">`)
	} else {
		b.WriteString(`<img alt="">`)
	}
	if icon == 0 {
		b.WriteString(`</button>`)
	} else {
		b.WriteString(`</div>`)
	}
	accept := "image/png,image/jpeg"
	if icon > 0 {
		accept = "image/png"
	}
	b.WriteString(`<input type="file" accept="` + accept + `" class="pwa-file" hidden>`)
	for _, v := range [][2]string{{"src", img.Src}, {"w", strconv.Itoa(img.Width)}, {"h", strconv.Itoa(img.Height)}} {
		b.WriteString(`<input type="hidden" data-pwa-value="` + v[0] + `" name="` + id + `_` + v[0] + `" value="` + esc(v[1]) + `">`)
	}
	stat := ""
	if src != "" && img.Width > 0 && img.Height > 0 {
		stat = fmt.Sprintf("%d × %d px", img.Width, img.Height)
	}
	b.WriteString(`<p class="pwa-media-status" role="status">` + esc(stat) + `</p>`)
	if icon == 0 {
		b.WriteString(`<label class="pwa-caption" for="pwa_` + id + `_label">` + esc(l("Screenshot label", "Ekran görüntüsü etiketi")) + `</label><input type="text" id="pwa_` + id + `_label" name="` + id + `_label" maxlength="100" value="` + esc(img.Label) + `">`)
	}
	b.WriteString(`<div class="pwa-shot-tools"><button type="button" class="button pwa-drop" hidden>` + esc(l("Choose image", "Görsel seç")) + `</button>`)
	if icon == 0 {
		b.WriteString(`<button type="button" class="button pwa-move" data-dir="-1" title="` + esc(l("Move earlier", "Öne taşı")) + `" aria-label="` + esc(l("Move screenshot earlier", "Ekran görüntüsünü öne taşı")) + `" hidden>←</button><button type="button" class="button pwa-move" data-dir="1" title="` + esc(l("Move later", "Sona taşı")) + `" aria-label="` + esc(l("Move screenshot later", "Ekran görüntüsünü sona taşı")) + `" hidden>→</button><span class="pwa-drag-handle" draggable="true" title="` + esc(l("Drag to reorder; arrow buttons also work", "Sırala: sürükle veya ok düğmelerini kullan")) + `" aria-hidden="true" hidden>⠿</span>`)
	}
	b.WriteString(`<button type="button" class="button pwa-remove" data-remove-image="` + esc(l("Remove image", "Görseli kaldır")) + `" data-remove-slot="` + esc(l("Remove", "Kaldır")) + `" hidden>` + esc(l("Remove image", "Görseli kaldır")) + `</button>`)
	b.WriteString(`</div></div>`)
	return b.String()
}

func mediaGroup(key, title, example string, limit int, images []config.Image, l func(string, string) string) string {
	var b strings.Builder
	b.WriteString(`<fieldset class="pwa-media-group" data-group="` + key + `" data-title="` + esc(title) + `" data-limit="` + strconv.Itoa(limit) + `"><legend>` + esc(title) + ` <small class="pwa-group-count">` + strconv.Itoa(countImages(images)) + ` / ` + strconv.Itoa(limit) + `</small></legend><p class="pwa-muted">` + esc(l("Suggested size: ", "Önerilen boyut: ")+example) + `</p><div class="pwa-media-grid">`)
	last := 0
	for i, img := range images {
		if i < limit && img.Src != "" {
			last = i + 1
		}
	}
	for i := 0; i < last; i++ {
		b.WriteString(mediaCard(mediaName(key, i+1), title+" · "+strconv.Itoa(i+1), 0, images[i], l))
	}
	b.WriteString(`</div><template class="pwa-extra">` + mediaCard(mediaName(key, 1), title, 0, config.Image{}, l) + `</template><button type="button" class="pwa-add" hidden><strong>` + esc(l("Add screenshots", "Ekran görüntüsü ekle")) + `</strong><span>` + esc(l("Choose from Media Library or drop files here", "Medya Kitaplığı’ndan seçin veya dosyaları buraya bırakın")) + `</span></button><input type="file" class="pwa-group-files" accept="image/png,image/jpeg" multiple hidden><p class="pwa-group-status pwa-muted" role="status"></p></fieldset>`)
	return b.String()
}

func issueStep(s string) int {
	switch s {
	case "name", "short_name", "description", "paths", "language":
		return 1
	case "appearance", "icon192", "icon512", "apple":
		return 2
	case "mobile", "desktop":
		return 3
	case "install_label", "categories", "shortcuts":
		return 4
	}
	if strings.HasPrefix(s, "mobile_") || strings.HasPrefix(s, "desktop_") {
		return 3
	}
	if strings.HasPrefix(s, "shortcut_") {
		return 4
	}
	return 0
}

func hasImages(images []config.Image) bool {
	for _, i := range images {
		if i.Src != "" {
			return true
		}
	}
	return false
}
