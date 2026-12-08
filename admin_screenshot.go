package main

// Phase 3: Screenshot Designer (spec module 2).
//
// The designer itself runs in the administrator's browser on a Canvas 2D
// surface (assets/js/studio-screenshot-designer.js). This file owns the server
// side: the tab, the versioned design list in the Studio draft, and the one
// write that is not a design document - appending an uploaded export to the
// core DRAFT screenshots. Nothing here publishes anything: designs live in the
// Studio draft, a generated screenshot lands in the core draft, and both reach
// the public manifest only through the existing Publish action.

import (
	"encoding/json"
	"errors"
	"io"
	"net/url"
	"strconv"
	"strings"

	"example.org/pursae-web-app/internal/config"
	"example.org/pursae-web-app/internal/studio"
)

// shotsStep is the admin tab index of the screenshot designer. The rc.2 tabs
// (0-5) and the Phase 2 install-experience designer (6) keep their numbers.
const shotsStep = 7

// shotDesignsField is the hidden form field that carries the versioned design
// list. It is a JSON array, validated server-side like every other form value.
const shotDesignsField = "pwa_screenshot_designs"

// maxShotPayloadBytes bounds the submitted design list before JSON decoding.
// Eight designs must fit inside the per-design 8 KiB and whole-list budget; the
// larger transport cap only rejects an obviously malformed request early.
const maxShotPayloadBytes = 64 * 1024

var errShotPayload = errors.New("screenshot design payload is invalid")

// parseScreenshotDesigns decodes the hidden design list. An empty value means
// "no designs"; anything that is not one JSON array (or is oversized) is
// refused without touching storage.
func parseScreenshotDesigns(raw string) ([]studio.ScreenshotDesign, error) {
	if strings.TrimSpace(raw) == "" {
		return []studio.ScreenshotDesign{}, nil
	}
	if len(raw) > maxShotPayloadBytes {
		return nil, errShotPayload
	}
	dec := json.NewDecoder(strings.NewReader(raw))
	var list []studio.ScreenshotDesign
	if err := dec.Decode(&list); err != nil {
		return nil, errShotPayload
	}
	// Exactly one JSON value: trailing data is not a valid design list.
	var tail any
	if err := dec.Decode(&tail); err != io.EOF {
		return nil, errShotPayload
	}
	if list == nil {
		list = []studio.ScreenshotDesign{}
	}
	return list, nil
}

// appendDraftScreenshot validates one exported image against the same rules the
// published manifest enforces (config.Upload, PNG/JPEG, 320-3840 px, at most
// 2.3:1, one consistent aspect ratio per group, group limit) and appends it to
// the core DRAFT. The caller writes the core option with the existing ordered
// path, so the published Live configuration is never touched.
//
// The width, height and MIME come from the exported Blob read back in the
// browser (createImageBitmap). The server cannot decode the file here; it
// validates that the claim is a valid manifest entry and that the URL is a
// same-site uploads URL of the matching extension. The browser harness checks
// the actual bytes of the uploaded attachment.
func appendDraftScreenshot(c config.Config, group, src, mime, label string, width, height int, site string) (config.Config, string) {
	var list *[]config.Image
	limit := config.MobileLimit
	switch group {
	case "mobile":
		list, limit = &c.Mobile, config.MobileLimit
	case "desktop":
		list, limit = &c.Desktop, config.DesktopLimit
	default:
		return c, "shot_group"
	}
	normalized, err := config.Upload(src, site)
	if err != nil || normalized == "" {
		return c, "shot_src"
	}
	canonical := config.MIME(normalized)
	if canonical == "" || (mime != "" && mime != canonical) {
		return c, "shot_mime"
	}
	if !config.Text(label, 100) {
		return c, "shot_label"
	}
	if width < studio.MinScreenshotSide || width > studio.MaxScreenshotSide || height < studio.MinScreenshotSide || height > studio.MaxScreenshotSide {
		return c, "shot_size"
	}
	if width*10 > height*23 || height*10 > width*23 {
		return c, "shot_ratio"
	}
	// The rc.2 Screenshots tab saves a fixed-size slot list, so the stored draft
	// can contain empty slots. They are not screenshots: count and compare only
	// real entries and drop the empty slots when the list is rewritten.
	filled := make([]config.Image, 0, len(*list)+1)
	for _, existing := range *list {
		if existing.Src == "" && existing.Width == 0 && existing.Height == 0 {
			continue
		}
		if existing.Src == normalized {
			return c, "shot_duplicate"
		}
		filled = append(filled, existing)
	}
	if len(filled) >= limit {
		return c, "shot_count"
	}
	if len(filled) > 0 {
		first := filled[0]
		if first.Width*height != first.Height*width {
			return c, "shot_group_ratio"
		}
	}
	filled = append(filled, config.Image{Src: normalized, Width: width, Height: height, Label: label})
	*list = filled
	return c, ""
}

// MaxShotItems bounds one ordered "add all" request. The published limits are
// 5 mobile + 8 desktop screenshots; the transport cap is only a little above
// that so a malformed request is refused before any validation work.
const MaxShotItems = 16

// shotDisplayLimit is how many screenshots a user agent shows from the whole
// manifest, both form factors together: web.dev states "Only eight screenshots
// will be shown. If more are added, the user agent simply ignores them"
// (https://web.dev/articles/web-apps/richer-install-ui). It is deliberately not
// the same number as the per-group limits (config.MobileLimit = 5,
// config.DesktopLimit = 8): those bound validation and storage, while this is a
// display rule the browser applies to the combined list. A site that fills both
// groups (up to 13 entries) therefore exceeds it, and the designer warns.
const shotDisplayLimit = 8

// shotItemsField carries the ordered batch list. It is a JSON array of
// shotItem values, validated one by one in the order the browser exported them.
const shotItemsField = "pwa_shot_items"

// shotItem is one exported image of an ordered batch request.
type shotItem struct {
	Group  string `json:"group"`
	Src    string `json:"src"`
	Mime   string `json:"mime"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Label  string `json:"label"`
}

// shotRejection is one refused batch item. The page reports the index, the
// label the administrator saw and the same localized reason the single-add path
// uses, so a batch can never fail silently.
type shotRejection struct {
	Index int
	Label string
	Code  string
}

// parseShotItems decodes the hidden ordered batch list. Anything that is not
// exactly one JSON array, is oversized or is empty is refused without touching
// storage.
func parseShotItems(raw string) ([]shotItem, error) {
	if strings.TrimSpace(raw) == "" {
		return nil, errShotPayload
	}
	if len(raw) > maxShotPayloadBytes {
		return nil, errShotPayload
	}
	dec := json.NewDecoder(strings.NewReader(raw))
	var list []shotItem
	if err := dec.Decode(&list); err != nil {
		return nil, errShotPayload
	}
	var tail any
	if err := dec.Decode(&tail); err != io.EOF {
		return nil, errShotPayload
	}
	if len(list) == 0 || len(list) > MaxShotItems {
		return nil, errShotPayload
	}
	return list, nil
}

// appendDraftScreenshots applies one ordered batch to the core DRAFT. Items are
// validated in request order against the candidate state, so group limits and
// the one-aspect-ratio-per-group rule see the earlier items exactly as the
// published manifest will. Every rejection is collected (a refused item is
// skipped while the rest are still checked), but the caller writes nothing when
// the list is non-empty: the request is all-or-nothing.
func appendDraftScreenshots(c config.Config, items []shotItem, site string) (config.Config, []shotRejection) {
	var rejects []shotRejection
	for i, item := range items {
		next, code := appendDraftScreenshot(c, item.Group, item.Src, item.Mime, item.Label, item.Width, item.Height, site)
		if code != "" {
			rejects = append(rejects, shotRejection{Index: i, Label: item.Label, Code: code})
			continue
		}
		c = next
	}
	return c, rejects
}

// shotPreset is one offered output size. The list mirrors
// assets/js/screenshot-layout.js; the custom size path accepts anything the
// validator allows.
type shotPreset struct {
	Key   string `json:"key"`
	Group string `json:"group"`
	W     int    `json:"w"`
	H     int    `json:"h"`
}

// shotSource is one screenshot already in the draft, offered as a quick source.
type shotSource struct {
	Src    string `json:"src"`
	Width  int    `json:"width"`
	Height int    `json:"height"`
	Label  string `json:"label,omitempty"`
	Group  string `json:"group"`
}

type shotLimits struct {
	Designs        int     `json:"designs"`
	DesignBytes    int     `json:"design_bytes"`
	Mobile         int     `json:"mobile"`
	Desktop        int     `json:"desktop"`
	MinSide        int     `json:"min_side"`
	MaxSide        int     `json:"max_side"`
	MaxRatio       float64 `json:"max_ratio"`
	DisplayTotal   int     `json:"display_total"`
	MaxInputMB     int     `json:"max_input_mb"`
	MaxInputPixels int     `json:"max_input_pixels"`
	TextRunes      int     `json:"text_runes"`
}

// shotDesignerPayload is everything the browser designer needs, embedded in one
// HTML data attribute. It contains the administrator's own draft designs and
// same-site upload URLs only, never file bytes.
type shotDesignerPayload struct {
	Designs   []studio.ScreenshotDesign  `json:"designs"`
	Defaults  studio.ScreenshotDesign    `json:"defaults"`
	Presets   []shotPreset               `json:"presets"`
	Templates []string                   `json:"templates"`
	Limits    shotLimits                 `json:"limits"`
	Strings   map[string]string          `json:"strings"`
	Messages  map[string]designerMessage `json:"messages"`
	Sources   []shotSource               `json:"sources"`
	AppName   string                     `json:"app_name"`
	SiteHost  string                     `json:"site_host"`
}

func shotPresets() []shotPreset {
	return []shotPreset{
		{"mobile-720", "mobile", 720, 1280},
		{"mobile-1080", "mobile", 1080, 1920},
		{"mobile-2160", "mobile", 1080, 2160},
		{"desktop-720", "desktop", 1280, 720},
		{"desktop-1080", "desktop", 1920, 1080},
	}
}

// shotStrings is the browser-facing catalogue for the designer. It is rendered
// by the server in the site language, so the JavaScript never needs a
// translation API (ARCHITECTURE §10.7).
func shotStrings(l translator) map[string]string {
	return map[string]string{
		"title":             l("Screenshot designer", "Ekran görüntüsü tasarımcısı"),
		"intro":             l("Turn a website screenshot into a store-style promo image. Everything happens in this browser: original files are never modified and nothing is public until you publish.", "Bir web sitesi ekran görüntüsünü mağaza tarzı tanıtım görseline dönüştürün. Her şey bu tarayıcıda olur: özgün dosyalar değiştirilmez ve siz yayımlayana kadar hiçbir şey herkese açık olmaz."),
		"source":            l("1. Source screenshot", "1. Kaynak ekran görüntüsü"),
		"source_media":      l("Choose from Media Library", "Medya Kitaplığı’ndan seç"),
		"source_file":       l("Choose a file", "Dosya seç"),
		"source_url":        l("Image URL", "Görsel adresi"),
		"use_url":           l("Use URL", "Adresi kullan"),
		"source_draft":      l("Use a draft screenshot", "Taslak ekran görüntüsünü kullan"),
		"no_source":         l("No screenshot selected yet.", "Henüz ekran görüntüsü seçilmedi."),
		"local_reselect":    l("This design was saved with a local file. Choose the same file again to preview and export it; the file was never uploaded.", "Bu tasarım yerel bir dosyayla kaydedildi. Önizlemek ve dışa aktarmak için aynı dosyayı yeniden seçin; dosya hiç yüklenmedi."),
		"preset":            l("2. Output size", "2. Çıktı boyutu"),
		"preset_custom":     l("Custom size", "Özel boyut"),
		"width":             l("Width (px)", "Genişlik (px)"),
		"height":            l("Height (px)", "Yükseklik (px)"),
		"template":          l("3. Template", "3. Şablon"),
		"tpl_pure":          l("Pure", "Sade"),
		"tpl_device":        l("Device showcase", "Cihaz vitrini"),
		"tpl_feature":       l("Feature highlight", "Özellik vurgusu"),
		"tpl_split":         l("Split layout", "Bölünmüş düzen"),
		"tpl_fullbleed":     l("Full bleed", "Tam kaplama"),
		"background":        l("Background", "Arka plan"),
		"gradient":          l("Gradient (second colour)", "Gradyan (ikinci renk)"),
		"gradient_none":     l("No gradient", "Gradyan yok"),
		"radius":            l("Corner radius", "Köşe yarıçapı"),
		"shadow":            l("Shadow", "Gölge"),
		"shadow_none":       l("None", "Yok"),
		"shadow_soft":       l("Soft", "Yumuşak"),
		"shadow_medium":     l("Medium", "Orta"),
		"shadow_strong":     l("Strong", "Güçlü"),
		"frame":             l("Draw a device frame", "Cihaz çerçevesi çiz"),
		"framing":           l("4. Position and framing", "4. Konum ve çerçeveleme"),
		"fit":               l("Fit (whole screenshot visible)", "Sığdır (tüm görüntü görünür)"),
		"fill":              l("Fill (crop to the box)", "Doldur (kutuya kırp)"),
		"scale":             l("Scale (%)", "Ölçek (%)"),
		"offset_x":          l("X offset (px)", "X kaydırma (px)"),
		"offset_y":          l("Y offset (px)", "Y kaydırma (px)"),
		"move_hint":         l("Drag the preview to move. Arrow keys move by 10 px, Shift+arrows by 1 px; + and - change the scale.", "Taşımak için önizlemeyi sürükleyin. Ok tuşları 10 px, Shift+oklar 1 px taşır; + ve - ölçeği değiştirir."),
		"text":              l("5. Text (optional)", "5. Metin (isteğe bağlı)"),
		"headline":          l("Headline", "Başlık"),
		"supporting":        l("Supporting text", "Destekleyici metin"),
		"font_size":         l("Font size (px)", "Yazı boyutu (px)"),
		"weight":            l("Weight", "Kalınlık"),
		"align":             l("Alignment", "Hizalama"),
		"align_start":       l("Start", "Başa"),
		"align_center":      l("Center", "Ortaya"),
		"align_end":         l("End", "Sona"),
		"text_color":        l("Text colour", "Metin rengi"),
		"text_pos":          l("Text position", "Metin konumu"),
		"top":               l("Top", "Üst"),
		"bottom":            l("Bottom", "Alt"),
		"padding":           l("Padding", "İç boşluk"),
		"export":            l("6. Export", "6. Dışa aktar"),
		"format":            l("Format", "Biçim"),
		"quality":           l("JPEG quality", "JPEG kalitesi"),
		"advanced":          l("Advanced options", "Gelişmiş seçenekler"),
		"preview":           l("Preview", "Önizleme"),
		"preview_alt":       l("Live preview of the promo image.", "Tanıtım görselinin canlı önizlemesi."),
		"export_button":     l("Export image", "Görseli dışa aktar"),
		"download":          l("Download", "İndir"),
		"save_media":        l("Save to Media Library", "Medya Kitaplığı’na kaydet"),
		"save_media_retry":  l("Retry upload", "Yüklemeyi yeniden dene"),
		"attach":            l("Save to Media Library", "Medya Kitaplığı’na kaydet"),
		"add_draft":         l("Add to draft screenshots", "Taslak ekran görüntülerine ekle"),
		"group":             l("Form factor", "Form faktörü"),
		"group_mobile":      l("Mobile / narrow", "Mobil / dar"),
		"group_desktop":     l("Desktop / wide", "Masaüstü / geniş"),
		"label":             l("Screenshot label", "Ekran görüntüsü etiketi"),
		"saved":             l("Saved designs", "Kayıtlı tasarımlar"),
		"no_designs":        l("No saved designs yet. Configure a design and choose Save draft.", "Henüz kayıtlı tasarım yok. Bir tasarım hazırlayıp Taslağı kaydet’i seçin."),
		"design_limit":      l("At most 8 screenshot designs can be stored. Delete one before adding another.", "En fazla 8 ekran görüntüsü tasarımı saklanabilir. Yenisini eklemeden önce birini silin."),
		"new":               l("New design", "Yeni tasarım"),
		"duplicate":         l("Duplicate design", "Tasarımı çoğalt"),
		"delete":            l("Delete design", "Tasarımı sil"),
		"reset":             l("Reset to defaults", "Varsayılanlara dön"),
		"apply":             l("Apply template and style to selected", "Şablon ve stili seçilenlere uygula"),
		"select_all":        l("Select all designs", "Tüm tasarımları seç"),
		"batch":             l("Batch export selected", "Seçilenleri toplu dışa aktar"),
		"batch_add":         l("Add all to draft screenshots", "Tümünü taslak ekran görüntülerine ekle"),
		"batch_add_hint":    l("Exports each selected design, uploads it to the Media Library, then adds all of them in this order in one save. If any item fails, nothing is added.", "Seçilen her tasarımı dışa aktarır, Medya Kitaplığı’na yükler ve hepsini bu sırayla tek seferde ekler. Herhangi bir öğe başarısız olursa hiçbiri eklenmez."),
		"batch_uploading":   l("Uploading item {n} of {total}…", "{total} öğeden {n}. yükleniyor…"),
		"batch_add_done":    l("Uploaded {ok} screenshots in batch order. Saving them in one request…", "{ok} ekran görüntüsü toplu işlem sırasıyla yüklendi. Tek istekle kaydediliyor…"),
		"batch_add_failed":  l("The batch could not be uploaded completely, so nothing was added. The downloaded files are unchanged.", "Toplu işlem tamamen yüklenemediği için hiçbir şey eklenmedi. İndirilen dosyalar değişmedi."),
		"cancel":            l("Cancel", "İptal"),
		"undo":              l("Undo", "Geri al"),
		"redo":              l("Redo", "Yinele"),
		"status_ready":      l("Ready. Nothing has been saved or uploaded yet.", "Hazır. Henüz hiçbir şey kaydedilmedi veya yüklenmedi."),
		"need_source":       l("Choose a source screenshot first.", "Önce bir kaynak ekran görüntüsü seçin."),
		"too_large":         l("That file is larger than 25 MiB. Choose a smaller image.", "Bu dosya 25 MiB’den büyük. Daha küçük bir görsel seçin."),
		"too_many_pixels":   l("That image has more than 40 megapixels. Choose a smaller image.", "Bu görsel 40 megapikselden büyük. Daha küçük bir görsel seçin."),
		"bad_type":          l("Choose a PNG or JPEG image.", "PNG veya JPEG bir görsel seçin."),
		"header_unreadable": l("The image header could not be read within the first 1 MiB. Re-save the file as PNG or JPEG and try again.", "Görsel başlığı ilk 1 MiB içinde okunamadı. Dosyayı PNG veya JPEG olarak yeniden kaydedin ve tekrar deneyin."),
		"decode_failed":     l("That image could not be decoded. It may be corrupt or not really a PNG/JPEG file.", "Bu görsel çözülemedi. Bozuk olabilir veya gerçekten PNG/JPEG olmayabilir."),
		"tainted":           l("The image could not be read because it comes from another site. Use a same-site Media Library image or a local file.", "Görsel başka bir siteden geldiği için okunamadı. Site içi bir Medya Kitaplığı görseli veya yerel dosya kullanın."),
		"invalid_url":       l("Use a same-site Media Library PNG or JPEG URL.", "Site içi bir Medya Kitaplığı PNG veya JPEG adresi kullanın."),
		"bad_output":        l("Each side must be 320-3840 px and the longer side at most 2.3 times the shorter side.", "Her kenar 320-3840 piksel, uzun kenar kısa kenarın en fazla 2,3 katı olmalı."),
		"export_failed":     l("The image could not be exported. Try a smaller size or another format.", "Görsel dışa aktarılamadı. Daha küçük bir boyut veya başka bir biçim deneyin."),
		"export_done":       l("Exported image read back from the Blob.", "Dışa aktarılan görsel Blob’dan yeniden okundu."),
		"uploading":         l("Uploading to Pursae…", "Pursae’ye yükleniyor…"),
		"upload_failed":     l("The upload failed. You can download the image and add it from the Screenshots tab instead.", "Yükleme başarısız oldu. Görseli indirip Ekran görüntüleri sekmesinden ekleyebilirsiniz."),
		"upload_forbidden":  l("This account cannot upload to the Media Library. Download the image and add it from the Screenshots tab, or ask an administrator with upload permission.", "Bu hesap Medya Kitaplığı’na yükleme yapamıyor. Görseli indirip Ekran görüntüleri sekmesinden ekleyin veya yükleme izni olan bir yöneticiden yardım isteyin."),
		"upload_done":       l("Saved to the Media Library as a new attachment.", "Yeni bir ek olarak Medya Kitaplığı’na kaydedildi."),
		"metadata_mismatch": l("Pursae returned different image metadata. Check the new attachment before adding it.", "Pursae farklı görsel bilgileri döndürdü. Eklemeden önce yeni eki kontrol edin."),
		"add_group_ratio":   l("Its aspect ratio does not match the other screenshots in this group. Choose the other group or export a matching size.", "En-boy oranı bu gruptaki diğer ekran görüntüleriyle uyuşmuyor. Diğer grubu seçin veya uyumlu bir boyut dışa aktarın."),
		"add_group_full":    l("This group is full. Remove a screenshot in the Screenshots tab first.", "Bu grup dolu. Önce Ekran görüntüleri sekmesinden bir görüntü kaldırın."),
		"add_done":          l("Added to the draft screenshots. Publish to include it in the manifest.", "Taslak ekran görüntülerine eklendi. Manifeste dahil etmek için yayımlayın."),
		"add_failed":        l("The screenshot could not be added. Nothing was changed.", "Ekran görüntüsü eklenemedi. Hiçbir şey değişmedi."),
		"display_warning":   l("Browsers show at most eight screenshots from the manifest in total (web.dev); any further image is stored but ignored. This app accepts up to 5 mobile and 8 desktop screenshots.", "Tarayıcılar manifestteki en fazla sekiz ekran görüntüsünü toplamda gösterir (web.dev); fazlası saklanır ama yok sayılır. Bu uygulama en fazla 5 mobil ve 8 masaüstü ekran görüntüsü kabul eder."),
		"saved_draft":       l("Screenshot designs draft saved. Nothing is public until you publish.", "Ekran görüntüsü tasarımları taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz."),
		"batch_progress":    l("Exporting item {n} of {total}…", "{total} öğeden {n}. dışa aktarılıyor…"),
		"batch_done":        l("Batch finished: {ok} exported, {failed} failed.", "Toplu işlem bitti: {ok} dışa aktarıldı, {failed} başarısız."),
		"batch_cancelled":   l("Batch cancelled after {ok} of {total} items. No screenshots were added.", "Toplu işlem {total} öğeden {ok} tanesinden sonra iptal edildi. Hiçbir ekran görüntüsü eklenmedi."),
		"batch_failed":      l("Export failed for {n}. Select the item and retry.", "{n} için dışa aktarma başarısız oldu. Öğeyi seçip yeniden deneyin."),
		"batch_none":        l("Select at least one saved design.", "En az bir kayıtlı tasarım seçin."),
		"applied":           l("Template and style applied to {n} selected designs. Save the draft to keep it.", "Şablon ve stil {n} seçili tasarıma uygulandı. Kalıcı olması için taslağı kaydedin."),
		"select_design":     l("Edit this design", "Bu tasarımı düzenle"),
		"keyboard_hint":     l("Every drag also has numeric controls; the preview is focusable and accepts arrow keys, + and -.", "Her sürüklemenin sayısal bir karşılığı vardır; önizleme odaklanabilir ve ok tuşları, + ve - kabul eder."),
		"noscript":          l("The visual designer needs JavaScript. Saved designs below are read-only; no existing data is changed.", "Görsel tasarımcı JavaScript gerektirir. Aşağıdaki kayıtlı tasarımlar salt okunurdur; mevcut veriler değişmez."),
		"filename":          l("screenshot", "ekran-goruntusu"),

		// RC.5 phase 4: the Screenshots destination, the capture workspace and the
		// focused design editor (blueprint §6). One catalogue, rendered by the
		// server in the site language, so no script needs a translation API.
		"gallery_remove_confirm": l("Remove this screenshot from the draft? The image file stays in the Media Library.", "Bu ekran görüntüsü taslaktan kaldırılsın mı? Görsel dosyası Medya Kitaplığı’nda kalır."),
		"gallery_removed":        l("Removed from the draft. Save draft to apply it.", "Taslaktan kaldırıldı. Uygulamak için taslağı kaydedin."),
		"gallery_moved":          l("Order changed. Save draft to apply it.", "Sıra değişti. Uygulamak için taslağı kaydedin."),
		"gallery_replaced":       l("Replaced. Save draft to apply it.", "Değiştirildi. Uygulamak için taslağı kaydedin."),
		"gallery_added":          l("Added to the draft list. Save draft to apply it.", "Taslak listesine eklendi. Uygulamak için taslağı kaydedin."),
		"gallery_uploading":      l("Uploading…", "Yükleniyor…"),
		"gallery_group_full":     l("This group is full. Remove a screenshot first.", "Bu grup dolu. Önce bir ekran görüntüsünü kaldırın."),
		"gallery_group_ratio":    l("Its shape differs from the first screenshot in this group, so browsers would ignore it. Choose another image or replace the first one.", "Şekli bu gruptaki ilk ekran görüntüsünden farklı olduğu için tarayıcılar yok sayar. Başka bir görsel seçin veya ilkini değiştirin."),
		"gallery_choose_image":   l("Choose a PNG or JPEG image between 320 and 3840 px on each side.", "Her kenarı 320–3840 piksel olan bir PNG veya JPEG görsel seçin."),
		"gallery_paste_empty":    l("No image found on the clipboard. Copy an image first.", "Panoda görsel bulunamadı. Önce bir görsel kopyalayın."),
		"gallery_drop":           l("Drop images here to add them.", "Eklemek için görselleri buraya bırakın."),
		"gallery_delete":         l("Delete", "Sil"),
		"gallery_cancel":         l("Cancel", "İptal"),
		"gallery_remove":         l("Remove", "Kaldır"),

		"capture_title":            l("Capture from my website", "Siteden ekran görüntüsü al"),
		"capture_mode_element":     l("Element capture — exactly the frame below", "Öğe yakalama — tam olarak aşağıdaki çerçeve"),
		"capture_mode_region":      l("Region capture — this browser crops to the frame", "Bölge yakalama — bu tarayıcı çerçeveye kırpar"),
		"capture_mode_tab":         l("Tab capture — choose this tab, then correct the area", "Sekme yakalama — bu sekmeyi seçin, sonra alanı düzeltin"),
		"capture_mode_unavailable": l("Capture needs HTTPS — upload or paste a screenshot instead", "Görüntü almak için HTTPS gerekir — bunun yerine görsel yükleyin veya yapıştırın"),
		"capture_visitor":          l("Visitor view", "Ziyaretçi görünümü"),
		"capture_signed_in":        l("Signed-in view", "Oturum açmış görünüm"),
		"capture_target_mobile":    l("Mobile screenshots", "Mobil ekran görüntüleri"),
		"capture_target_desktop":   l("Desktop screenshots", "Masaüstü ekran görüntüleri"),
		"capture_idle":             l("Set the page and size, then choose Capture. Your browser asks once which tab to share; stop sharing at any time.", "Sayfayı ve boyutu ayarlayıp Görüntü al’ı seçin. Tarayıcınız hangi sekmeyi paylaşacağınızı bir kez sorar; paylaşımı istediğiniz an durdurabilirsiniz."),
		"capture_starting":         l("Waiting for the browser's share prompt…", "Tarayıcının paylaşım penceresi bekleniyor…"),
		"capture_denied":           l("Capture was not started, so nothing was uploaded. Choose Capture to try again.", "Görüntü alınmadı, hiçbir şey yüklenmedi. Yeniden denemek için Görüntü al’ı seçin."),
		"capture_failed":           l("The browser could not capture this tab. Nothing was uploaded; try again or upload an image.", "Tarayıcı bu sekmeyi yakalayamadı. Hiçbir şey yüklenmedi; yeniden deneyin veya bir görsel yükleyin."),
		"capture_stopped":          l("Screen sharing stopped.", "Ekran paylaşımı durduruldu."),
		"capture_review":           l("Captured frame. Select an area or keep the whole picture, then add it.", "Görüntü alındı. Bir alan seçin veya tüm görüntüyü koruyun, sonra ekleyin."),
		"capture_size":             l("Capture size", "Görüntü boyutu"),
		"capture_shown_at":         l("Shown at {n} % (capture always uses 100 %)", "{n} % boyutunda (görüntü her zaman 100 % alınır)"),
		"capture_area_none":        l("Whole picture", "Tüm görüntü"),
		"capture_area_value":       l("Area {w} × {h} px at {x}, {y}", "{x}, {y} noktasında {w} × {h} piksel alan"),
		"capture_area_css":         l("= {w} × {h} px on screen", "= ekranda {w} × {h} piksel"),
		"capture_ratio_hint":       l("Browsers accept at most 2.3:1. Suggested crop: {w} × {h}.", "Tarayıcılar en fazla 2,3:1 kabul eder. Önerilen kırpma: {w} × {h}."),
		"capture_apply_suggestion": l("Use the suggested area", "Önerilen alanı kullan"),
		"capture_add":              l("Add to {group}", "{group} bölümüne ekle"),
		"capture_added":            l("Added to the draft screenshots. Publish to include it in the manifest.", "Taslak ekran görüntülerine eklendi. Manifeste dahil etmek için yayımlayın."),
		"capture_retake":           l("Retake", "Yeniden al"),
		"capture_another":          l("Capture another", "Yeni görüntü al"),
		"capture_select":           l("Select area", "Alan seç"),
		"capture_whole":            l("Use the whole picture", "Tüm görüntüyü kullan"),
		"capture_offsite":          l("Links that leave your site are blocked here.", "Burada sitenizden ayrılan bağlantılar engellenir."),

		"editor_back":        l("Back", "Geri"),
		"editor_zoom_fit":    l("Zoom: fit", "Yakınlaştırma: sığdır"),
		"editor_zoom_100":    l("Zoom: 100 %", "Yakınlaştırma: 100 %"),
		"editor_use":         l("Use in my app", "Uygulamamda kullan"),
		"editor_download":    l("Download image", "Görseli indir"),
		"editor_save_media":  l("Save to Media Library", "Medya Kitaplığı’na kaydet"),
		"editor_duplicate":   l("Duplicate", "Çoğalt"),
		"editor_delete":      l("Delete", "Sil"),
		"editor_batch":       l("Batch…", "Toplu işlem…"),
		"editor_more":        l("More actions", "Diğer eylemler"),
		"editor_original":    l("Original", "Özgün"),
		"editor_templates":   l("Templates", "Şablonlar"),
		"editor_objects":     l("What to edit", "Neyi düzenleyeceksiniz"),
		"object_screenshot":  l("Screenshot", "Ekran görüntüsü"),
		"object_headline":    l("Headline", "Başlık"),
		"object_background":  l("Background", "Arka plan"),
		"object_frame":       l("Frame", "Çerçeve"),
		"object_export":      l("Export", "Dışa aktarma"),
		"editor_crop_hint":   l("Drag a rectangle over the screenshot to crop it. Esc cancels.", "Kırpmak için ekran görüntüsünün üzerine bir dikdörtgen çizin. Esc iptal eder."),
		"editor_crop":        l("Crop", "Kırp"),
		"editor_resize_hint": l("Drag a corner handle to resize the screenshot; drag it to move.", "Yeniden boyutlandırmak için köşe tutamacını sürükleyin; taşımak için görüntüyü sürükleyin."),
		"editor_step_export": l("Exported", "Dışa aktarıldı"),
		"editor_step_upload": l("Uploaded", "Yüklendi"),
		"editor_step_add":    l("Added to the app", "Uygulamaya eklendi"),
		"editor_progress":    l("Step {n} of {total}: {step}…", "Adım {n} / {total}: {step}…"),
		"editor_retry":       l("Retry", "Yeniden dene"),
		"editor_done":        l("Added to your draft screenshots. Publish to include it in the manifest.", "Taslak ekran görüntülerinize eklendi. Manifeste dahil etmek için yayımlayın."),
		"editor_failed":      l("The last step failed, so nothing was added. Retry resumes from there.", "Son adım başarısız oldu, hiçbir şey eklenmedi. Yeniden dene oradan devam eder."),
		"editor_need_upload": l("Choose a source screenshot first.", "Önce bir kaynak ekran görüntüsü seçin."),
		"editor_saved_ok":    l("Saved to the Media Library.", "Medya Kitaplığı’na kaydedildi."),
		"editor_batch_title": l("Batch", "Toplu işlem"),
		"save_draft":         l("Save draft", "Taslağı kaydet"),
	}
}

// shotDesignerPayloadFor builds the browser payload from the current draft and
// the administrator's saved draft app.
func shotDesignerPayloadFor(st studio.State, c config.Config, site string, l translator) shotDesignerPayload {
	sources := []shotSource{}
	for _, group := range []struct {
		key   string
		items []config.Image
	}{{"mobile", c.Mobile}, {"desktop", c.Desktop}} {
		for _, item := range group.items {
			if src, err := config.Upload(item.Src, site); err == nil && src != "" {
				sources = append(sources, shotSource{Src: src, Width: item.Width, Height: item.Height, Label: item.Label, Group: group.key})
			}
		}
	}
	messages := map[string]designerMessage{}
	for code, m := range studio.Messages() {
		messages[code] = designerMessage{EN: m.EN, TR: m.TR}
	}
	host := ""
	if u, err := url.Parse(site); err == nil {
		host = u.Host
	}
	designs := st.Draft.ScreenshotDesigns
	if designs == nil {
		designs = []studio.ScreenshotDesign{}
	}
	return shotDesignerPayload{
		Designs:   designs,
		Defaults:  studio.DefaultScreenshotDesign(),
		Presets:   shotPresets(),
		Templates: studio.ScreenshotTemplates,
		Limits: shotLimits{
			Designs: studio.MaxScreenshotDesigns, DesignBytes: studio.MaxDesignBytes,
			Mobile: config.MobileLimit, Desktop: config.DesktopLimit,
			MinSide: studio.MinScreenshotSide, MaxSide: studio.MaxScreenshotSide,
			MaxRatio: studio.MaxScreenshotRatio, DisplayTotal: shotDisplayLimit,
			MaxInputMB: 25, MaxInputPixels: 40_000_000, TextRunes: studio.MaxDesignTextRunes,
		},
		Strings:  shotStrings(l),
		Messages: messages,
		Sources:  sources,
		AppName:  c.Name,
		SiteHost: host,
	}
}

// shotNotices renders the destination-level feedback (saved/added/refused). It
// lives above the gallery, not inside the editor, because an add request lands
// back on the gallery view.
func (u *adminUI) shotNotices(issues []studio.FieldError, saved, added, batchAdded bool) {
	if saved {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("Screenshot designs draft saved. Nothing is public until you publish.", "Ekran görüntüsü tasarımları taslağı kaydedildi. Yayımlayana kadar hiçbir şey herkese açık olmaz.") + `</p></div>`)
	}
	if added {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("Screenshot added to the draft. Publish to include it in the manifest.", "Ekran görüntüsü taslağa eklendi. Manifeste dahil etmek için yayımlayın.") + `</p></div>`)
	}
	if batchAdded {
		u.w(`<div role="status" class="pwa-alert"><p>` + u.say("Screenshots added to the draft in batch order. Publish to include them in the manifest.", "Ekran görüntüleri toplu işlem sırasıyla taslağa eklendi. Manifeste dahil etmek için yayımlayın.") + `</p></div>`)
	}
	if len(issues) > 0 {
		u.w(`<div role="alert" class="pwa-alert pwa-error"><h3>` + u.say("Screenshots need attention", "Ekran görüntülerinde düzeltilmesi gerekenler") + `</h3><p>` + u.say("Nothing was saved. Fix the fields marked below, then save again.", "Hiçbir şey kaydedilmedi. Aşağıda işaretli alanları düzeltip yeniden kaydedin.") + `</p><ul>`)
		for _, e := range issues {
			u.w(`<li><code>` + esc(e.Field) + `</code> ` + esc(e.EN) + ` / ` + esc(e.TR) + `</li>`)
		}
		u.w(`</ul></div>`)
	}
}

// shotDesigner renders the focused design editor (blueprint §6.2). The script
// builds the rail, the canvas chrome and the inspector; the server renders the
// workspace shell, the no-JavaScript notice, the stored design list and the
// hidden payload, so what is stored is always visible and the form still
// round-trips without JavaScript.
func (u *adminUI) shotDesigner(st studio.State, issues []studio.FieldError, saved, added, batchAdded bool) {
	l := u.l
	payload := shotDesignerPayloadFor(st, u.siteConfig, u.site, l)
	raw, _ := json.Marshal(payload)
	designsRaw := []byte("[]")
	if len(st.Draft.ScreenshotDesigns) > 0 {
		designsRaw, _ = json.Marshal(st.Draft.ScreenshotDesigns)
	}
	u.w(`<div id="pwa-shot-designer" class="pwa-workspace pwa-shot-workspace" data-pwa-workspace="editor" data-pwa-lang="` + l("en", "tr") + `" data-pwa-shots="` + esc(string(raw)) + `" hidden>`)
	u.w(`<header class="pwa-workspace-bar"><button type="button" class="button" data-pwa-workspace-back>` + u.say("← Back", "← Geri") + `</button><h2>` + u.say("Screenshot designer", "Ekran görüntüsü tasarımcısı") + `</h2><div id="pwa-shot-saved-controls" class="pwa-shot-toolbar"></div></header>`)
	u.w(`<p class="pwa-alert pwa-enhance-hint">` + u.say("The visual designer needs JavaScript. Saved designs above are read-only; no existing data is changed.", "Görsel tasarımcı JavaScript gerektirir. Yukarıdaki kayıtlı tasarımlar salt okunurdur; mevcut veriler değişmez.") + `</p>`)
	u.w(`<div class="pwa-shot-layout">`)
	u.w(`<aside class="pwa-shot-rail" id="pwa-shot-rail" aria-label="` + u.say("Screenshots and templates", "Ekran görüntüleri ve şablonlar") + `">`)
	u.w(`<h3>` + u.say("This form factor", "Bu form faktörü") + `</h3><ul id="pwa-shot-list" class="pwa-shot-list">`)
	if len(st.Draft.ScreenshotDesigns) == 0 {
		u.w(`<li class="pwa-muted">` + u.say("No saved designs yet. Configure a design and choose Save draft.", "Henüz kayıtlı tasarım yok. Bir tasarım hazırlayıp Taslağı kaydet’i seçin.") + `</li>`)
	}
	for _, d := range st.Draft.ScreenshotDesigns {
		source := d.Source
		switch {
		case source == studio.LocalScreenshotFile:
			source = l("Local file (re-select when editing)", "Yerel dosya (düzenlerken yeniden seçin)")
		case source == "":
			source = l("No source", "Kaynak yok")
		}
		u.w(`<li><strong>` + esc(d.Template) + `</strong> · ` + strconv.Itoa(d.Output.W) + ` × ` + strconv.Itoa(d.Output.H) + ` · ` + esc(strings.ToUpper(d.Format)) + `<br><span class="pwa-muted">` + esc(source) + `</span></li>`)
	}
	u.w(`</ul><div id="pwa-shot-templates" class="pwa-shot-templates"></div></aside>`)
	u.w(`<div class="pwa-shot-centre" id="pwa-shot-centre"><div class="pwa-shot-canvas-wrap" id="pwa-shot-canvas-wrap"><canvas id="pwa-shot-canvas" width="720" height="1280" tabindex="0" role="img" aria-label="` + u.say("Live preview of the promo image.", "Tanıtım görselinin canlı önizlemesi.") + `" aria-describedby="pwa-shot-canvas-alt">` + u.say("Preview needs JavaScript.", "Önizleme JavaScript gerektirir.") + `</canvas></div><p class="pwa-muted" id="pwa-shot-canvas-alt">` + u.say("The canvas is keyboard operable: arrow keys move the screenshot, + and - change the scale.", "Tuval klavyeyle kullanılabilir: ok tuşları görüntüyü taşır, + ve - ölçeği değiştirir.") + `</p><div class="pwa-shot-label-row"><label for="pwa-shot-label">` + u.say("Screenshot label", "Ekran görüntüsü etiketi") + `</label><input type="text" id="pwa-shot-label" maxlength="100" autocomplete="off"><label class="pwa-sr-only" for="pwa-shot-group">` + u.say("Form factor", "Form faktörü") + `</label><select hidden id="pwa-shot-group"><option value="mobile">` + u.say("Mobile / narrow", "Mobil / dar") + `</option><option value="desktop">` + u.say("Desktop / wide", "Masaüstü / geniş") + `</option></select></div><p class="pwa-shot-status" id="pwa-shot-status" role="status" aria-live="polite">` + u.say("Ready. Nothing has been saved or uploaded yet.", "Hazır. Henüz hiçbir şey kaydedilmedi veya yüklenmedi.") + `</p><p class="pwa-shot-info" id="pwa-shot-export-info" role="status" aria-live="polite"></p><p class="pwa-muted" id="pwa-shot-batch-status" role="status" aria-live="polite"></p></div>`)
	u.w(`<aside class="pwa-shot-inspector" id="pwa-shot-controls" aria-label="` + u.say("Selected object", "Seçili nesne") + `"><p class="pwa-muted">` + u.say("The visual controls need JavaScript. Your saved designs are listed in the left column.", "Görsel kontroller JavaScript gerektirir. Kayıtlı tasarımlarınız sol sütunda listelenir.") + `</p></aside>`)
	u.w(`</div>`)
	u.w(`<a id="pwa-shot-attachment" hidden target="_blank" rel="noopener"></a>`)
	// The add contract lives in the editor (always rendered on this destination):
	// hidden fields, the ordered batch list and the one submit the capture
	// workspace and "Use in my app" press after an explicit click.
	u.shotAddFields()
	u.w(`<p class="pwa-muted" id="pwa-shot-add-status" role="status"></p>`)
	// hiddenField is the single source of truth the form posts. Without
	// JavaScript it carries the stored list unchanged, so a no-JS save is a
	// no-op instead of a destructive write.
	u.w(`<textarea hidden name="` + shotDesignsField + `" id="` + shotDesignsField + `">` + esc(string(designsRaw)) + `</textarea>`)
	u.w(`</div>`)
}
