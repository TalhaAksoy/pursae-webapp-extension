package main

// RC.5 phase 4: the Screenshots destination (blueprint §6).
//
// The destination used to be two stacked rc.4 panels: the fixed-slot media
// groups of step 3 and the six-fieldset designer of step 7. It is now one
// gallery (manifest order, form-factor segments, per-card problems in plain
// words) that opens two focused workspaces: the capture workspace (§6.1) and the
// design editor (§6.2).
//
// The stored shape never changes. A gallery card owns exactly the rc.4 fields
// (`mobile_3_src`, `_w`, `_h`, `_label`), so reorder/remove/replace are a rename
// of the same inputs and the existing destination save path validates them; a
// captured or exported image is added through the existing `add_screenshot` /
// `add_screenshots` actions, which already re-validate and write the core draft.
//
// Everything here is admin-only markup. The scripts that drive it are inserted
// by assets/js/admin.js only when this screen is rendered (assets/js/shot-lib.js
// + shot-capture.js + studio-screenshot-designer.js).

import (
	"fmt"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// shotProblem is one plain-language reason a card does not follow the web.dev
// screenshot rules. The rule itself is enforced by the server; the text explains
// what to do, never just what is wrong.
type shotProblem struct{ Text string }

// screenshotProblems mirrors the rules already enforced by config.Normalize and
// studio.ValidateScreenshotDesigns, so the gallery can never say "fine" about an
// image the save would refuse.
func screenshotProblems(img config.Image, first config.Image, site string, l translator) []shotProblem {
	var out []shotProblem
	src, err := config.Upload(img.Src, site)
	if err != nil || src == "" {
		return append(out, shotProblem{l(
			"The image address is no longer a same-site upload. Replace it with a Media Library image.",
			"Görsel adresi artık site içi bir yükleme değil. Medya Kitaplığı’ndan bir görselle değiştirin.")})
	}
	if mime := config.MIME(src); mime != "image/png" && mime != "image/jpeg" {
		out = append(out, shotProblem{l(
			"Use a PNG or JPEG image. Other formats are not accepted.",
			"PNG veya JPEG bir görsel kullanın. Diğer biçimler kabul edilmez.")})
	}
	if !config.Text(img.Label, 100) {
		out = append(out, shotProblem{l(
			"The label is too long. Use at most 100 characters.",
			"Etiket çok uzun. En fazla 100 karakter kullanın.")})
	}
	if img.Width < studio.MinScreenshotSide || img.Height < studio.MinScreenshotSide {
		out = append(out, shotProblem{fmt.Sprintf(l(
			"Too small — each side needs at least %d px (this one is %d × %d).",
			"Çok küçük — her kenar en az %d piksel olmalı (bu görsel %d × %d)."),
			studio.MinScreenshotSide, img.Width, img.Height)})
	}
	if img.Width > studio.MaxScreenshotSide || img.Height > studio.MaxScreenshotSide {
		out = append(out, shotProblem{fmt.Sprintf(l(
			"Too large — each side may be at most %d px (this one is %d × %d).",
			"Çok büyük — her kenar en fazla %d piksel olabilir (bu görsel %d × %d)."),
			studio.MaxScreenshotSide, img.Width, img.Height)})
	}
	if img.Width > 0 && img.Height > 0 && (img.Width*10 > img.Height*23 || img.Height*10 > img.Width*23) {
		out = append(out, shotProblem{l(
			"Too stretched — the longer side may be at most 2.3 times the shorter side.",
			"Çok uzun — uzun kenar kısa kenarın en fazla 2,3 katı olabilir.")})
	}
	if first.Src != "" && first.Width > 0 && first.Height > 0 && img.Width > 0 && img.Height > 0 && first.Width*img.Height != first.Height*img.Width {
		out = append(out, shotProblem{fmt.Sprintf(l(
			"Its shape differs from the first screenshot in this group (%d × %d). Browsers expect one shape per group.",
			"Şekli bu gruptaki ilk ekran görüntüsünden farklı (%d × %d). Tarayıcılar her grupta tek şekil bekler."),
			first.Width, first.Height)})
	}
	return out
}

// screenshotsGallery renders the default Screenshots view: one segmented
// Mobile/Desktop switch, the gallery in manifest order, and ONE primary
// "Add screenshots" menu with the three acquisition paths.
func (u *adminUI) screenshotsGallery(c config.Config, st studio.State) {
	l := u.l
	mobile, desktop := countImages(c.Mobile), countImages(c.Desktop)
	total := mobile + desktop
	u.w(`<div class="pwa-gallery" id="pwa-gallery" data-pwa-gallery data-pwa-display-total="` + strconv.Itoa(shotDisplayLimit) + `" data-pwa-mobile-limit="` + strconv.Itoa(config.MobileLimit) + `" data-pwa-desktop-limit="` + strconv.Itoa(config.DesktopLimit) + `">`)
	u.w(`<div class="pwa-gallery-bar"><div class="pwa-segmented" role="group" aria-label="` + u.say("Form factor", "Form faktörü") + `">`)
	u.w(`<button type="button" class="button pwa-chip" data-pwa-gallery-group="mobile" aria-pressed="true">` + u.say("Mobile", "Mobil") + ` <span class="pwa-gallery-tab-count" data-pwa-tab-count="mobile">` + strconv.Itoa(mobile) + `</span></button>`)
	u.w(`<button type="button" class="button pwa-chip" data-pwa-gallery-group="desktop" aria-pressed="false">` + u.say("Desktop", "Masaüstü") + ` <span class="pwa-gallery-tab-count" data-pwa-tab-count="desktop">` + strconv.Itoa(desktop) + `</span></button>`)
	u.w(`</div><p class="pwa-gallery-count" id="pwa-gallery-count" data-pwa-gallery-count>` + esc(displayCountSentence(total, l)) + `</p>`)
	u.w(`<div class="pwa-gallery-add"><button type="button" class="button button-primary" data-pwa-add-open aria-expanded="false" aria-controls="pwa-add-menu" id="pwa-add-screenshots">` + u.say("Add screenshots", "Ekran görüntüsü ekle") + `</button><div class="pwa-add-menu" id="pwa-add-menu" data-pwa-add-menu hidden><button type="button" class="pwa-add-choice" data-pwa-add="capture"><strong>` + u.say("Capture from my website", "Siteden ekran görüntüsü al") + `</strong><span>` + u.say("Take the picture in this browser; you pick the page and size.", "Görüntüyü bu tarayıcıda alın; sayfayı ve boyutu siz seçin.") + `</span></button><button type="button" class="pwa-add-choice" data-pwa-add="library"><strong>` + u.say("Media Library", "Medya Kitaplığı") + `</strong><span>` + u.say("Choose an image you already uploaded.", "Zaten yüklediğiniz bir görseli seçin.") + `</span></button><button type="button" class="pwa-add-choice" data-pwa-add="upload"><strong>` + u.say("Upload images", "Görsel yükle") + `</strong><span>` + u.say("Pick files, drop them here or paste from the clipboard.", "Dosya seçin, buraya bırakın veya panodan yapıştırın.") + `</span></button><p class="pwa-muted">` + u.say("Original files are never modified.", "Özgün dosyalar hiçbir zaman değiştirilmez.") + `</p></div><input type="file" accept="image/png,image/jpeg" multiple data-pwa-add-files hidden></div>`)
	u.w(`</div>`)
	u.w(`<p class="pwa-muted pwa-gallery-status" role="status" aria-live="polite" data-pwa-gallery-status></p>`)

	for _, group := range []struct {
		key, labelEN, labelTR string
		items                 []config.Image
		limit                 int
		emptyEN, emptyTR      string
	}{
		{"mobile", "mobile", "mobil", c.Mobile, config.MobileLimit,
			"No mobile screenshots yet. Add a picture of your site for the Android install window.",
			"Henüz mobil ekran görüntüsü yok. Android kurulum penceresi için sitenizin bir görüntüsünü ekleyin."},
		{"desktop", "desktop", "masaüstü", c.Desktop, config.DesktopLimit,
			"No desktop screenshots yet. Add a wide picture of your site for the desktop install window.",
			"Henüz masaüstü ekran görüntüsü yok. Masaüstü kurulum penceresi için sitenizin geniş bir görüntüsünü ekleyin."},
	} {
		hidden := ""
		if group.key != "mobile" {
			hidden = " hidden"
		}
		u.w(`<div class="pwa-gallery-pane" data-pwa-gallery-pane="` + group.key + `"` + hidden + `>`)
		u.w(`<div class="pwa-gallery-empty" data-pwa-gallery-empty` + map[bool]string{true: " hidden", false: ""}[countImages(group.items) > 0] + `><p>` + u.say(group.emptyEN, group.emptyTR) + `</p><div class="pwa-gallery-empty-actions">`)
		for _, action := range []struct {
			key, titleEN, titleTR, textEN, textTR, icon string
		}{
			{"capture", "Capture from my website", "Siteden ekran görüntüsü al", "Pick a page and size; the browser asks once which tab to share.", "Bir sayfa ve boyut seçin; tarayıcı hangi sekmeyi paylaşacağınızı bir kez sorar.", `<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>`},
			{"library", "Media Library", "Medya Kitaplığı", "Choose an image that is already in your library.", "Kitaplığınızda zaten olan bir görseli seçin.", `<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 15l5-5 4 4 3-3 6 6"/>`},
			{"upload", "Upload images", "Görsel yükle", "Choose files, drop them here or paste from the clipboard.", "Dosya seçin, buraya bırakın veya panodan yapıştırın.", `<path d="M12 16V4M7 9l5-5 5 5"/><path d="M4 16v3a2 2 0 002 2h12a2 2 0 002-2v-3"/>`},
		} {
			u.w(`<button type="button" class="pwa-action-card" data-pwa-add="` + action.key + `"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">` + action.icon + `</svg><strong>` + u.say(action.titleEN, action.titleTR) + `</strong><span>` + u.say(action.textEN, action.textTR) + `</span></button>`)
		}
		u.w(`</div></div>`)
		u.w(`<ul class="pwa-gallery-grid" data-pwa-gallery-grid="` + group.key + `" data-pwa-group-limit="` + strconv.Itoa(group.limit) + `">`)
		first := config.Image{}
		for i, img := range group.items {
			if img.Src == "" {
				continue
			}
			if first.Src == "" {
				first = img
			}
			u.galleryCard(group.key, i+1, img, first, group.limit)
		}
		u.w(`</ul></div>`)
	}
	u.w(`<p class="pwa-muted pwa-gallery-hint">` + u.say("Drag a card or use its arrow buttons to change the order browsers show. The order here is the order in the manifest.", "Tarayıcıların gösterdiği sırayı değiştirmek için kartı sürükleyin veya ok düğmelerini kullanın. Buradaki sıra manifestteki sıradır.") + `</p>`)
	// The add action contract of the rc.4 designer, kept in the destination so a
	// captured or exported image can be appended without a new route.
	u.w(`</div>`)
}

// galleryCard renders one screenshot with its rc.4 hidden fields. The index is
// the 1-based slot the server parses (`mobile_1_src` …), and the script renames
// the same inputs after a reorder or a removal.
func (u *adminUI) galleryCard(group string, index int, img config.Image, first config.Image, limit int) {
	l := u.l
	src := u.mediaURL(img)
	name := mediaName(group, index)
	mime := strings.ToUpper(strings.TrimPrefix(config.MIME(src), "image/"))
	if mime == "" {
		mime = strings.ToUpper(strings.TrimPrefix(config.MIME(img.Src), "image/"))
	}
	label := img.Label
	if strings.TrimSpace(label) == "" {
		label = l("Screenshot", "Ekran görüntüsü")
	}
	problems := screenshotProblems(img, first, u.site, l)
	u.w(`<li class="pwa-shot-card" data-pwa-shot data-pwa-group="` + group + `" data-pwa-index="` + strconv.Itoa(index) + `" data-pwa-limit="` + strconv.Itoa(limit) + `">`)
	u.w(`<div class="pwa-shot-preview"><span class="pwa-shot-handle" data-pwa-shot-handle draggable="true" aria-hidden="true">⠿</span><img loading="lazy" alt="" src="` + esc(src) + `"></div>`)
	u.w(`<div class="pwa-shot-body"><label class="pwa-sr-only" for="pwa_` + name + `_label">` + u.say("Screenshot label", "Ekran görüntüsü etiketi") + `</label><input type="text" id="pwa_` + name + `_label" name="` + name + `_label" data-pwa-shot-label-input value="` + esc(img.Label) + `" maxlength="100" placeholder="` + esc(label) + `"><span class="pwa-muted pwa-shot-size" data-pwa-shot-size>` + strconv.Itoa(img.Width) + ` × ` + strconv.Itoa(img.Height) + ` · ` + esc(mime) + `</span>`)
	if len(problems) == 0 {
		u.w(`<p class="pwa-shot-problems pwa-shot-ok" data-pwa-shot-problems>` + u.say("Looks good to browsers.", "Tarayıcılar için uygun.") + `</p>`)
	} else {
		u.w(`<ul class="pwa-shot-problems" data-pwa-shot-problems>`)
		for _, p := range problems {
			u.w(`<li>` + esc(p.Text) + `</li>`)
		}
		u.w(`</ul>`)
	}
	u.w(`</div>`)
	u.w(`<div class="pwa-shot-actions"><span class="pwa-shot-movers"><button type="button" class="button pwa-shot-move" data-pwa-shot-move="-1" aria-label="` + u.say("Move up", "Yukarı taşı") + `">↑</button><button type="button" class="button pwa-shot-move" data-pwa-shot-move="1" aria-label="` + u.say("Move down", "Aşağı taşı") + `">↓</button></span><button type="button" class="button" data-pwa-shot-replace>` + u.say("Replace", "Değiştir") + `</button><button type="button" class="button" data-pwa-shot-edit>` + u.say("Edit design", "Tasarımı düzenle") + `</button><button type="button" class="button pwa-shot-remove" data-pwa-shot-remove>` + u.say("Remove", "Kaldır") + `</button></div>`)
	u.w(`<input type="hidden" name="` + name + `_src" value="` + esc(img.Src) + `"><input type="hidden" name="` + name + `_w" value="` + strconv.Itoa(img.Width) + `"><input type="hidden" name="` + name + `_h" value="` + strconv.Itoa(img.Height) + `">`)
	u.w(`</li>`)
}

// displayCountSentence is the honest counter: browsers show at most eight
// screenshots from the whole manifest, both form factors together.
func displayCountSentence(total int, l translator) string {
	if total <= shotDisplayLimit {
		return fmt.Sprintf(l("%d of %d shown by browsers", "%d / %d tarayıcıda gösterilir"), total, shotDisplayLimit)
	}
	return fmt.Sprintf(l("%d screenshots — browsers show only the first %d", "%d ekran görüntüsü — tarayıcılar yalnızca ilk %d tanesini gösterir"), total, shotDisplayLimit)
}

// shotAddFields renders the hidden add contract used by the capture workspace
// and the editor: the exported Blob's read-back size and MIME, the group, the
// label, and the ordered batch list. The browser fills them only after the
// explicit "Add to …" click.
func (u *adminUI) shotAddFields() {
	u.w(`<textarea hidden name="` + shotItemsField + `" id="` + shotItemsField + `"></textarea>`)
	for _, field := range []string{"shot_group", "shot_src", "shot_width", "shot_height", "shot_mime", "shot_label"} {
		u.w(`<input type="hidden" name="` + field + `" id="pwa_` + field + `">`)
	}
	u.w(`<button type="submit" hidden name="pwa_action" value="add_screenshot" id="pwa-shot-add-submit">` + u.say("Add to draft screenshots", "Taslak ekran görüntülerine ekle") + `</button>`)
	u.w(`<button type="submit" hidden name="pwa_action" value="add_screenshots" id="pwa-shot-add-items-submit">` + u.say("Add all to draft screenshots", "Tümünü taslak ekran görüntülerine ekle") + `</button>`)
}

// captureWorkspace renders the focused capture workspace (blueprint §6.1). It is
// hidden until the gallery opens it; Esc or Done returns to the gallery without
// losing the unsaved work of the page.
func (u *adminUI) captureWorkspace() {
	l := u.l
	home := safeSiteURL(u.site)
	u.w(`<section class="pwa-workspace pwa-capture" id="pwa-capture" data-pwa-capture data-pwa-home="` + esc(home) + `" hidden aria-label="` + u.say("Capture from my website", "Siteden ekran görüntüsü al") + `">`)
	u.w(`<header class="pwa-workspace-bar"><button type="button" class="button" data-pwa-workspace-back>` + u.say("← Back", "← Geri") + `</button><h2>` + u.say("Capture from my website", "Siteden ekran görüntüsü al") + `</h2><p class="pwa-capture-mode" data-pwa-capture-mode role="status">` + u.say("Checking what this browser supports…", "Bu tarayıcının neleri desteklediği kontrol ediliyor…") + `</p></header>`)
	u.w(`<div class="pwa-capture-bar"><div class="pwa-preview-address"><label class="pwa-sr-only" for="pwa-capture-url">` + u.say("Page or address on this site", "Bu sitedeki sayfa veya adres") + `</label><input type="text" list="pwa-capture-pages" inputmode="url" autocomplete="off" spellcheck="false" id="pwa-capture-url" data-pwa-capture-url value="` + esc(home) + `"><datalist id="pwa-capture-pages" data-pwa-capture-pages><option value="` + esc(home) + `">` + u.say("Home page", "Ana sayfa") + `</option></datalist><button type="button" class="button" data-pwa-capture-reload>` + u.say("Reload", "Yenile") + `</button></div>`)
	u.w(`<div class="pwa-segmented" role="group" aria-label="` + u.say("Capture size", "Görüntü boyutu") + `">`)
	for i, vp := range shotViewports() {
		u.w(`<button type="button" class="button pwa-chip" data-pwa-capture-viewport="` + vp.key + `" aria-pressed="` + strconv.FormatBool(i == 0) + `" title="` + esc(vp.name(l)) + `"><span aria-hidden="true">` + esc(vp.label) + `</span><span class="pwa-sr-only">` + esc(vp.name(l)) + `</span></button>`)
	}
	u.w(`</div><div class="pwa-segmented" role="group" aria-label="` + u.say("Visitor view", "Ziyaretçi görünümü") + `"><button type="button" class="button pwa-chip" data-pwa-capture-view="visitor" aria-pressed="true">` + u.say("Visitor view", "Ziyaretçi görünümü") + `</button><button type="button" class="button pwa-chip" data-pwa-capture-view="signed-in" aria-pressed="false">` + u.say("Signed-in view", "Oturum açmış görünüm") + `</button></div>`)
	u.w(`<div class="pwa-segmented" role="group" aria-label="` + u.say("Add to", "Şuraya ekle") + `"><button type="button" class="button pwa-chip" data-pwa-capture-target="mobile" aria-pressed="true">` + u.say("Mobile screenshots", "Mobil ekran görüntüleri") + `</button><button type="button" class="button pwa-chip" data-pwa-capture-target="desktop" aria-pressed="false">` + u.say("Desktop screenshots", "Masaüstü ekran görüntüleri") + `</button></div>`)
	u.w(`<button type="button" class="button button-primary" data-pwa-capture-start id="pwa-capture-start">` + u.say("Capture", "Görüntü al") + `</button></div>`)
	u.w(`<p class="pwa-muted pwa-capture-status" role="status" aria-live="polite" data-pwa-capture-status></p>`)
	u.w(`<div class="pwa-capture-stage" data-pwa-capture-stage><div class="pwa-capture-frame" data-pwa-capture-frame-box><iframe data-pwa-capture-frame credentialless title="` + u.say("Page you are capturing", "Görüntüsünü aldığınız sayfa") + `" src="` + esc(home) + `"></iframe></div><p class="pwa-capture-scale" data-pwa-capture-scale>` + u.say("Shown at 100 %", "100 % boyutunda") + `</p></div>`)
	u.reviewPanel()
	u.w(`</section>`)
}

// shotViewport is one capture preset (blueprint §6.1).
type shotViewport struct {
	key          string
	width        int
	height       int
	label        string
	nameEN       string
	nameTR       string
	group        string
	groupClass   string
	small        bool
	displayLabel string
}

func (v shotViewport) name(l translator) string { return l(v.nameEN, v.nameTR) }

func shotViewports() []shotViewport {
	return []shotViewport{
		{key: "mobile-390", width: 390, height: 844, label: "390×844", nameEN: "Mobile 390 × 844", nameTR: "Mobil 390 × 844", group: "mobile"},
		{key: "mobile-360", width: 360, height: 800, label: "360×800", nameEN: "Mobile 360 × 800", nameTR: "Mobil 360 × 800", group: "mobile"},
		{key: "tablet-768", width: 768, height: 1024, label: "768×1024", nameEN: "Tablet 768 × 1024", nameTR: "Tablet 768 × 1024", group: "desktop"},
		{key: "desktop-1440", width: 1440, height: 900, label: "1440×900", nameEN: "Desktop 1440 × 900", nameTR: "Masaüstü 1440 × 900", group: "desktop"},
		{key: "desktop-1280", width: 1280, height: 720, label: "1280×720", nameEN: "Desktop 1280 × 720", nameTR: "Masaüstü 1280 × 720", group: "desktop"},
	}
}

// reviewPanel is the frozen-frame review: the captured image, the region
// selection (drag or keyboard, numeric fields under Advanced), Retake and the
// explicit Add button. Nothing is uploaded before that click.
func (u *adminUI) reviewPanel() {
	u.w(`<div class="pwa-review" data-pwa-review hidden>`)
	u.w(`<div class="pwa-review-main"><div class="pwa-review-canvas-wrap" data-pwa-review-wrap><canvas data-pwa-review-canvas tabindex="0" role="img" aria-label="` + u.say("Captured screenshot. Draw a rectangle to select an area.", "Alınan ekran görüntüsü. Bir alan seçmek için dikdörtgen çizin.") + `"></canvas><div class="pwa-review-region" data-pwa-review-region hidden><span class="pwa-review-handle" data-pwa-review-handle="nw"></span><span class="pwa-review-handle" data-pwa-review-handle="ne"></span><span class="pwa-review-handle" data-pwa-review-handle="sw"></span><span class="pwa-review-handle" data-pwa-review-handle="se"></span></div></div><p class="pwa-muted pwa-review-hint">` + u.say("Select an area: drag a rectangle, or use the arrow keys to move it and Shift+arrows to resize it.", "Bir alan seçin: dikdörtgen çizin veya ok tuşlarıyla taşıyıp Shift+oklarla boyutlandırın.") + `</p></div>`)
	u.w(`<div class="pwa-review-side">`)
	u.w(`<p class="pwa-review-meta" data-pwa-review-meta></p>`)
	u.w(`<p class="pwa-review-problem" data-pwa-review-problem role="alert" hidden></p><p class="pwa-toolbar"><button type="button" class="button" data-pwa-review-suggestion id="pwa-review-suggestion" hidden>` + u.say("Use the suggested area", "Önerilen alanı kullan") + `</button></p>`)
	u.w(`<div class="pwa-toolbar"><button type="button" class="button" data-pwa-review-select>` + u.say("Select area", "Alan seç") + `</button><button type="button" class="button" data-pwa-review-reset hidden>` + u.say("Use the whole picture", "Tüm görüntüyü kullan") + `</button><button type="button" class="button" data-pwa-review-retake>` + u.say("Retake", "Yeniden al") + `</button></div>`)
	u.w(`<details class="pwa-details pwa-review-advanced"><summary>` + u.say("Advanced", "Gelişmiş") + `</summary><div class="pwa-review-numbers">`)
	for _, field := range []struct{ key, labelEN, labelTR string }{{"x", "Area x", "Alan x"}, {"y", "Area y", "Alan y"}, {"w", "Area width", "Alan genişliği"}, {"h", "Area height", "Alan yüksekliği"}} {
		u.w(`<div class="pwa-field"><label for="pwa-review-` + field.key + `">` + u.say(field.labelEN, field.labelTR) + `</label><input type="number" min="0" step="1" inputmode="numeric" id="pwa-review-` + field.key + `" data-pwa-review-number="` + field.key + `"></div>`)
	}
	u.w(`</div><p class="pwa-muted">` + u.say("Numbers are captured pixels. Capturing always uses the full preset size; the area is cropped on export.", "Sayılar alınan görüntünün pikselleridir. Görüntü her zaman tam boyutta alınır; alan dışa aktarırken kırpılır.") + `</p></details>`)
	u.w(`<label class="pwa-field"><span>` + u.say("Screenshot label", "Ekran görüntüsü etiketi") + `</span><input type="text" maxlength="100" id="pwa-capture-label" data-pwa-capture-label></label>`)
	u.w(`<div class="pwa-toolbar pwa-review-actions"><button type="button" class="button button-primary" data-pwa-review-add id="pwa-review-add">` + u.say("Add to Mobile screenshots", "Mobil ekran görüntülerine ekle") + `</button><button type="button" class="button" data-pwa-review-another>` + u.say("Capture another", "Yeni görüntü al") + `</button></div>`)
	u.w(`<p class="pwa-review-add-status" role="status" aria-live="polite" data-pwa-review-status></p>`)
	u.w(`<div class="pwa-toolbar" data-pwa-review-fallback hidden><button type="button" class="button" data-pwa-review-upload>` + u.say("Upload an image instead", "Bunun yerine görsel yükle") + `</button><button type="button" class="button" data-pwa-review-paste>` + u.say("Paste from clipboard", "Panodan yapıştır") + `</button></div>`)
	u.w(`</div></div>`)
}

// screenshotsDestination renders the destination: gallery + the two focused
// workspaces (capture and editor), keeping the rc.4 panel anchors.
func (u *adminUI) screenshotsDestination(c config.Config, st studio.State, v adminRender) {
	u.panelOpen(3, "", "")
	u.shotNotices(v.ShotIssues, v.ShotsSaved, v.ShotAdded, v.ShotsBatchAdded)
	u.screenshotsGallery(c, st)
	// The two focused workspaces live inside the same panel: they replace the
	// gallery view instead of adding a second, empty section under it. The
	// historical #panel-designer anchor is kept for deep links.
	u.w(`<span id="panel-designer" class="pwa-anchor" tabindex="-1"></span>`)
	u.captureWorkspace()
	u.shotDesigner(st, v.ShotIssues, v.ShotsSaved, v.ShotAdded, v.ShotsBatchAdded)
	u.panelClose()
}
