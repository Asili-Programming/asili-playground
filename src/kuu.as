# Static file server for the Asili Playground, written in Asili itself. It uses Asili's HTTP
# framing layer (mkondo_tumikia_http, see examples/http_server in the Asili repo). Run
# `pata jenga --tenda` from the root of this repository (where pata.toml is), then open
# http://127.0.0.1:8080/.
#
# Asili's soma_faili reads text (UTF-8) files only — no raw-bytes file API yet — so the wasm
# binary is served pre-encoded as base64 text (see build.sh's `base64` step, producing
# pkg/asili_wasm_bg.wasm.b64) and decoded back to bytes by worker.js before instantiating it.
# Binary files (PNG icons, the WOFF font, the raw .wasm) therefore answer 404.
#
# The server serves a request path when it names a file the page needs: a text file at the root
# of the repository with a web type, or any text file under samples/, icons/, product-icons/,
# vendor/ or pkg/. Paths with a hidden name, "..", or "\" are refused, so src/, .git/, pata.toml
# and target/ are not reachable.
leta mfumo
leta matumizi
leta faili

# The Content-Type of a file, from its name.
kazi aina_ya(jina: Neno) -> Neno {
    ikiwa jina.maliza_na(".html") { rejesha "text/html; charset=utf-8" }
    ikiwa jina.maliza_na(".css") { rejesha "text/css; charset=utf-8" }
    ikiwa jina.maliza_na(".js") { rejesha "text/javascript; charset=utf-8" }
    ikiwa jina.maliza_na(".svg") { rejesha "image/svg+xml" }
    ikiwa jina.maliza_na(".json") { rejesha "application/json; charset=utf-8" }
    ikiwa jina.maliza_na(".webmanifest") { rejesha "application/manifest+json; charset=utf-8" }
    rejesha "text/plain; charset=utf-8"
}

# The file (relative to the repository root) that a request path names, or "" when the server
# does not serve that path.
kazi faili_ya_ombi(anwani: Neno) -> Neno {
    ikiwa anwani == "/" {
        rejesha "index.html"
    }
    ikiwa anwani.anza_na("/") {
        weka jina = anwani.kata(1, anwani.urefu())
        ikiwa jina.anza_na(".") || jina.ina("/.") || jina.ina("..") || jina.ina("\\") || jina.ina("//") {
            rejesha ""
        }
        ikiwa jina.anza_na("samples/") || jina.anza_na("icons/") || jina.anza_na("product-icons/") || jina.anza_na("vendor/") || jina.anza_na("pkg/") {
            rejesha jina.clona()
        }
        ikiwa !jina.ina("/") && (jina.maliza_na(".html") || jina.maliza_na(".css") || jina.maliza_na(".js") || jina.maliza_na(".svg") || jina.maliza_na(".webmanifest")) {
            rejesha jina.clona()
        }
    }
    rejesha ""
}

# kazi_jina for mkondo_tumikia_http: answers each request with the file it names.
kazi mtumishi(ombi: OmbiHttp) -> JibuHttp {
    weka jina = faili_ya_ombi(ombi.anwani)
    ikiwa jina.urefu() == 0 {
        rejesha JibuHttp { hali: 404, vichwa: kamusi(), mwili: "haipatikani: " + ombi.anwani }
    }
    linganisha soma_faili(jina.clona()) {
        Tokeo::Sawa(maudhui) => {
            weka vichwa = kamusi()
            vichwa.ingiza("Content-Type", aina_ya(jina.clona()))
            rejesha JibuHttp { hali: 200, vichwa: vichwa, mwili: maudhui }
        }
        Tokeo::Kosa(_) => {
            rejesha JibuHttp { hali: 404, vichwa: kamusi(), mwili: "haipatikani: " + ombi.anwani }
        }
    }
}

kazi kuu(hoja: Orodha<Neno>) -> Tupu {
    weka s = jaribu (mkondo_sikiliza("127.0.0.1:8080"))
    chapisha("Asili Playground inasikiliza kwenye http://127.0.0.1:8080")
    jaribu (mkondo_tumikia_http(s, "mtumishi", 4.0))
}
