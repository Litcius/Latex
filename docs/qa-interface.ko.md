# QA 상태 조회 (Litcius TeX)

자동화 테스터가 화면을 OCR로 읽지 않고 앱의 상태를 확인하기 위한 **읽기 전용** 인터페이스입니다.

## 켜고 끄기

- **설정 > QA 모드**에서 켭니다. 처음에는 꺼져 있고, 켠 상태는 앱을 다시 시작해도 유지됩니다.
- 켜져 있는 동안 아래 상태 표시줄에 `QA`가 보입니다.
- 끄거나 앱을 정상 종료하면 상태 파일이 지워집니다.

## 읽는 방법

앱이 상태를 파일 하나에 씁니다. 포트를 열지 않으며, 앱이 받는 명령은 없습니다.

| 운영체제 | 파일 |
| --- | --- |
| Windows | `%APPDATA%\org.litcius.tex\qa\status.json` |
| Linux | `~/.local/share/org.litcius.tex/qa/status.json` |

- UTF-8 JSON입니다. 새 파일을 다 쓴 다음 이름을 바꿔 교체하므로 쓰다 만 내용이 보이지 않습니다. 교체되는 순간 열기에 실패하면 잠시 뒤 다시 읽으세요.
- 상태가 바뀌면 약 0.2초 안에, 바뀌지 않아도 2초마다 다시 씁니다. 화면(프런트엔드)이 직접 보내므로 `updatedAt`이 6초 넘게 그대로면 화면이 멈췄거나 앱이 비정상 종료된 것입니다. `pid`로 구분하세요.
- 앱 창을 여러 개 띄우면 마지막에 쓴 앱의 상태만 남습니다. 하나만 띄우고 시험하고, `pid`로 확인하세요.
- 창을 오래 최소화해 두면 운영체제가 화면의 타이머를 늦춰 갱신이 1분까지 벌어질 수 있습니다. 시험 중에는 최소화하지 마세요.
- 파일을 고쳐도 앱에는 아무 영향이 없습니다.

## 내용

시각은 UTC ISO 8601, 시간 길이는 밀리초, 줄과 열은 1부터 셉니다. 값이 없으면 `null`입니다.

```jsonc
{
  "schema": 1,                 // 필드의 뜻이 바뀌거나 없어지면 올라갑니다. 필드 추가로는 바뀌지 않습니다.
  "sequence": 42,              // 쓸 때마다 1씩 증가
  "updatedAt": "2026-12-28T01:02:03.456Z",
  "app": { "name": "Litcius TeX", "version": "0.2.4-beta.1", "pid": 1234, "language": "ko" },
  "screen": "project",         // start | opening | project | error
  "error": null,               // screen이 error일 때 오류 문구
  "project": {                 // 열린 프로젝트가 없으면 null
    "id": "…", "name": "…", "path": "C:\\…\\doc",
    "rootDocument": "main.tex", "trusted": false
  },
  "editor": {
    "mode": "split",           // source | visual | split
    "pane": "visual",          // split에서 PDF 옆에 보이는 편집기: source | visual
    "activeFile": "main.tex",  // 프로젝트 기준 상대 경로
    "openFiles": [{ "path": "main.tex", "saved": true, "error": null }],
    "saved": true,             // 모든 파일이 디스크에 저장됨
    "cursor": { "line": 1, "column": 1 }
  },
  "build": {
    "state": "success",        // idle | running | success | failed | cancelled
    "startedAt": "…", "durationMs": 1830,
    "problem": null,           // 컴파일을 시작하지 못한 이유
    "errors": 0, "warnings": 1,
    "diagnostics": [{ "severity": "warning", "message": "…", "file": "main.tex", "line": 12 }],  // 최대 200개
    "pdfPath": "C:\\…\\main.pdf",
    "pdfStale": false          // 마지막 컴파일이 실패해 이전 PDF가 보이는 중
  },
  "visual": {                  // Visual 편집기가 보이지 않으면 null
    "pending": 0,              // 그리는 중이거나 기다리는 항목 수
    "items": [{
      "kind": "picture",       // equation | picture | inlinePicture | table
      "line": 20,
      "source": "\\begin{tikzpicture}…",  // 앞 120자
      "state": "rendered",     // pending | rendered | source
      "reason": null           // source일 때: untrusted | disabled | noTex | failed | unsupported
                               // failed면 "message"에 TeX 오류가 들어갑니다
    }]
  },
  "ui": {
    "dialog": null,            // 열린 대화상자 이름
    "question": null,          // 답을 기다리는 확인 창의 문구
    "updateBanner": false,
    "toasts": [{ "tone": "error", "message": "…" }]
  }
}
```

- `build`는 화면이 알고 있는 마지막 컴파일입니다. 프로젝트를 새로 열면 `idle`입니다. 시간 초과와 컴파일을 시작하지 못한 경우는 `failed`입니다. 컴파일 중에는 `durationMs`가 `null`이고 진단이 비어 있습니다.
- `pdfPath`는 이번에 연 뒤 마지막으로 성공한 컴파일이 만든 PDF(빌드 폴더 안)입니다. 성공한 컴파일이 아직 없으면 이전 PDF가 보여도 `null`입니다.
- `ui.question`은 확인 창의 제목과 문구입니다.

Visual 편집기는 화면 근처의 블록만 그립니다. `visual.items`에는 **지금 그려진 블록만** 들어가므로 전체를 검사하려면 스크롤하면서 읽어야 합니다.

`state`가 `rendered`라는 것은 앱이 그림이나 수식을 만들어 화면에 넣었다는 뜻이고, 눈에 보이는 모양이 맞는지까지 보장하지는 않습니다.

## Automation ID

주요 버튼과 입력창에는 언어 설정과 관계없이 바뀌지 않는 HTML `id`가 있습니다. Windows UI Automation에서는 `AutomationId`로 보입니다. QA 모드를 켜지 않아도 있습니다.

| id | 뜻 |
| --- | --- |
| `toolbar-home` | 프로젝트를 닫고 시작 화면으로 |
| `toolbar-sidebar`, `toolbar-panel` | 사이드바, 아래 패널 보이기 (`aria-pressed`) |
| `toolbar-insert` | 삽입 메뉴 |
| `toolbar-mode-source`, `toolbar-mode-visual`, `toolbar-mode-split` | 편집 모드 (`aria-checked`) |
| `toolbar-focus`, `focus-exit` | 글쓰기 모드 켜기, 끝내기 |
| `toolbar-compile` | 컴파일. 컴파일 중에는 같은 버튼이 취소이며 `aria-busy="true"` |
| `toolbar-auto` | 저장할 때마다 컴파일 (체크 상자) |
| `toolbar-build-settings`, `toolbar-search`, `toolbar-settings` | 빌드 설정, 파일 빨리 열기, 설정 |
| `status-problems` | 오류·경고 수, 누르면 문제 목록 |
| `status-compile` | 컴파일 상태 (컴파일 중 `aria-busy="true"`) |
| `status-save`, `status-sync`, `status-words`, `status-qa` | 저장 상태, GitHub 동기화, 단어 수, QA 배지 |
| `tab-files`, `tab-outline`, `tab-search`, `tab-check`, `tab-references`, `tab-symbols`, `tab-research`, `tab-claims`, `tab-snapshots`, `tab-history` | 사이드바 탭 (`aria-selected`) |
| `tab-problems`, `tab-log` | 아래 패널의 문제, 컴파일러 로그 탭 |
| `pdf-outline`, `pdf-prev-page`, `pdf-next-page`, `pdf-page-input` | PDF 개요, 이전·다음 쪽, 쪽 번호 |
| `pdf-zoom-out`, `pdf-zoom-in`, `pdf-fit-width`, `pdf-fit-page`, `pdf-find` | 축소, 확대, 너비·쪽 맞춤, PDF에서 찾기 |
| `pdf-mode-view`, `pdf-mode-edit`, `pdf-sync`, `pdf-print`, `pdf-export` | 보기, 배치 편집, 커서 위치 보기, 인쇄, 내보내기 |
| `pdf-compile` | PDF가 아직 없을 때의 컴파일 버튼 |
| `welcome-new`, `welcome-open`, `welcome-import` | 새 프로젝트, 폴더 열기, ZIP 가져오기 |
| `welcome-recent-<번호>` | 최근 프로젝트 (0부터) |
| `welcome-settings`, `welcome-toolchain`, `welcome-report`, `welcome-github` | 설정, TeX 확인, 문제 보고, GitHub 연결 |
| `update-notice` | 업데이트 알림 배너 (있으면 새 버전이 있음) |
| `update-now`, `update-cancel`, `update-page`, `update-notes`, `update-skip`, `update-dismiss` | 배너의 버튼. 설정 안의 같은 버튼은 `settings-update-…` |
| `dialog-<이름>` | 대화상자. 닫기 `-close`, 확인 `-ok`, 취소·닫기 `-cancel` (그 버튼이 있는 경우) |
| `question-<선택>`, `question-input` | 확인 창(`dialog-question`)의 버튼(`question-ok`, `question-cancel` 등)과 입력란 |
| `settings-theme`, `settings-language`, `settings-font-size`, `settings-word-wrap`, `settings-line-numbers`, `settings-minimap`, `settings-autosave`, `settings-autosave-delay-ms`, `settings-graphic-previews`, `settings-qa-mode`, `settings-check-updates`, `settings-update-check` | 설정 항목 |
| `new-project-name`, `new-project-parent`, `new-project-template-<템플릿>`, `new-project-github` | 새 프로젝트 입력 |
| `import-zip-file`, `import-zip-parent`, `import-zip-name` | ZIP 가져오기 입력. 데스크톱의 찾아보기 버튼은 입력란 id에 `-browse` |
| `picker-input` | 명령 팔레트·파일 열기의 입력란 |
| `trust-toggle` | 빌드 설정의 "프로젝트 신뢰/신뢰 해제". 컴파일 때 뜨는 신뢰 확인 창은 `question-ok`, `question-cancel` |
| `build-config-root-document`, `-engine`, `-timeout`, `-build-dir`, `-latexmk`, `-extra-args`, `-shell-escape` (모두 `build-config-` 접두) | 빌드 설정 입력 |
| `error-home`, `error-reload`, `error-copy`, `error-text` | 오류 화면 |

대화상자 이름(`ui.dialog`와 같음)은 `new-project`, `import-zip`, `build-config`, `toolchain`, `settings`, `shortcuts`, `palette`, `quick-open`, `stats`, `report`, `si`, `publication`, `readiness`, `zotero`, `zotero-update`, `github-connect`, `sync-conflicts`, `conflict`, `recovery`, 만들기 도구(`table`, `equation`, `figure`, `plot`, `diagram`) 등입니다.

## 하지 않는 일

이 인터페이스로는 프로젝트 신뢰 변경, 컴파일, 편집, 명령 실행을 할 수 없습니다. 상태에는 프로젝트의 절대 경로와 문서 일부가 들어가므로, 상태 파일을 외부에 공유하기 전에 확인하세요. 로그인 정보는 들어가지 않습니다.
