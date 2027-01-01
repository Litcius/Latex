# Litcius

[English](README.md)

연구 글쓰기를 위한 오프라인 우선 데스크톱 프로그램 두 개입니다. 작업물은 내 컴퓨터의
평범한 파일로 남고 계정이 필요 없습니다. 초기 버전이므로 오류가 있을 수 있습니다.
원본 사본을 보관하세요.

| 프로그램 | 하는 일 | 미리 필요한 것 |
| --- | --- | --- |
| **Litcius TeX** | 소스와 비주얼 모드로 LaTeX 작성, 표·수식·그림·그래프·다이어그램, PDF에서 그림 옮기기, Zotero 인용, GitHub 저장 | TeX Live 또는 MiKTeX |
| **Litcius Data Analysis** | 데이터 가져오기, 통계와 적합, 그래프, 원고에 넣을 그림·표·수치 게시 | 없음 (Python 포함) |

화면은 한국어와 영어입니다.

| | 한국어 | English |
| --- | --- | --- |
| 설치 | [설치 안내](docs/user-guide/install.ko.md) | [install.md](docs/user-guide/install.md) |
| Litcius TeX 설명서 | [사용 설명서](docs/user-guide/README.ko.md) | [Manual](docs/user-guide/README.md) |
| Data Analysis 설명서 | [사용 설명서](docs/user-guide/data-analysis.ko.md) | [Manual](docs/user-guide/data-analysis.md) |
| 베타 테스터 | [안내](docs/user-guide/beta.ko.md) | [Guide](docs/user-guide/beta.md) |

내려받기는 [Releases 페이지](https://github.com/litcius/latex/releases)에서 합니다.

## 소스에서 빌드

안정판 Rust, Node 22,
[Tauri 시스템 요구 사항](https://tauri.app/start/prerequisites/)이 필요합니다. 명령은
[영문 README](README.md#build-from-source)를 보세요. 코드 작업은
[docs/development](docs/development/README.md)를 참고하세요.

## 아직 시험하지 않은 것

- 실제 Zotero(시험은 흉내 서버로 했습니다).
- 실제 GitHub 로그인과 저장(시험은 모의 서버로 했습니다).
- 0.2.0 Windows 설치 파일의 실행.
- Windows와 macOS의 키 저장소.
- macOS에서는 앱이 시작되는지만 자동으로 확인했고, 사람이 써 본 적은 없습니다.
- 학술지 양식(IEEEtran, elsarticle, REVTeX, acmart)에서의 레이아웃 편집.

프로젝트에는 내 컴퓨터에서 동작하는 코드가 들어 있을 수 있습니다. 신뢰하기 전에
[SECURITY.md](SECURITY.md)를 읽으세요.

## 라이선스

[GPL-3.0-only](LICENSE). `templates/`의 문서 템플릿은 [MIT](templates/LICENSE)이므로 그것으로
쓴 글은 당신의 것입니다.
