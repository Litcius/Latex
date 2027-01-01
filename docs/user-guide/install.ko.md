# 설치

[English](install.md) · [Litcius TeX 사용 설명서](README.ko.md) · [Data Analysis 사용 설명서](data-analysis.ko.md)

프로그램은 두 개이고 **따로 설치합니다.** 필요한 것만 써도 됩니다. 설치 파일은
[Releases 페이지](https://github.com/litcius/latex/releases)에 있습니다. 0.2.4-beta.1을
기준으로 합니다.

| 운영체제 | Litcius TeX | Litcius Data Analysis |
| --- | --- | --- |
| Windows | `Litcius.TeX…-setup.exe` | `Litcius.Data.Analysis_…-setup.exe` |
| Linux | `.deb` 또는 `.AppImage` | `.deb` 또는 `.AppImage` |
| macOS (Apple Silicon) | `Litcius.TeX_…_aarch64.dmg` | `Litcius.Data.Analysis_…_aarch64.dmg` |
| 더 필요한 것 | TeX 배포판(아래) | 없음. Python과 라이브러리가 함께 들어 있습니다. |

macOS에서는 `.dmg`를 열고 앱을 **응용 프로그램** 폴더로 옮긴 뒤 실행하세요. Intel Mac용
파일은 없습니다.

`SHA256SUMS`로 받은 파일이 온전한지 확인할 수 있습니다. 0.1.0-beta.1에는 Zotero 연동처럼
0.2.0의 새 기능이 없습니다.

## TeX 설치 (Litcius TeX만)

Litcius TeX는 내 컴퓨터에 설치된 TeX로 PDF를 만듭니다. TeX를 먼저 설치하세요.

- **Windows**: [TeX Live](https://tug.org/texlive/) 또는
  [MiKTeX](https://miktex.org/download). latexmk에는
  [Strawberry Perl](https://strawberryperl.com/) 같은 Perl도 필요합니다.
- **Linux**: `sudo apt install texlive-full latexmk` 또는 배포판의 TeX Live.
- **macOS**: MacTeX 또는 `brew install --cask mactex-no-gui`.

TeX를 찾지 못하면 시작 화면이 알려 줍니다. 설치한 뒤 **다시 확인**을 누르세요. 특이한
폴더에 설치했을 때만 프로그램을 다시 시작하면 됩니다. **TeX 설치 확인** 명령으로 찾은
도구를 볼 수 있습니다.

## 서명되지 않은 설치 파일 경고

설치 파일은 **서명되어 있지 않아** 시스템이 경고합니다. 프로젝트에서 직접 받은 파일에만
다음과 같이 하세요.

- **Windows**: "Windows의 PC 보호" 창에서 **추가 정보**를 누르고 **실행**을 고릅니다.
- **macOS**: Apple의 인증을 받지 않았습니다. 첫 실행이 거부되면 **시스템 설정 > 개인정보 보호 및 보안**에서
  **그래도 열기**를 고릅니다.

0.2.0의 Windows 설치 파일은 Linux에서 만들었고 Windows에서 실행해 보지 않았습니다. 새
기능은 Linux에서만 시험했습니다. 문제가 있으면 0.1.0-beta.1로 돌아가세요.

macOS 앱은 GitHub의 Mac에서 만들었고, 그곳에서 시작되어 첫 화면이 나오는 것까지 자동으로
확인했습니다(0.2.4-beta.1). 그 밖의 기능은 Mac에서 시험하지 않았습니다.

## 업데이트

두 앱은 시작할 때 하루에 한 번까지 새 릴리즈가 있는지 확인하고, 있으면 위쪽에 한 줄로
알립니다. **설정**(Data Analysis는 시작 화면)에서 끌 수 있고 **지금 확인**도 있습니다. 확인은
`api.github.com`에 릴리즈 목록을 묻는 것뿐입니다. 사용자나 작업에 관한 정보는 보내지 않지만,
웹 페이지를 열 때처럼 GitHub는 IP 주소를 알게 됩니다.

- **지금 업데이트**를 누르면 릴리즈의 설치 파일을 내려받아 프로젝트 키로 서명되었는지
  확인하고, 작업을 저장한 뒤 설치하고 다시 시작합니다. 누르기 전에는 아무것도 내려받지
  않습니다. 빌드, 동기화, 계산이 실행 중이거나 저장할 수 없는 것이 있으면 설치하지 않습니다.
  Windows는 설치 프로그램을 실행하고, AppImage는 자기 파일을 바꾸며, `.deb`는 관리자 암호를
  묻습니다.
- 그럴 수 없으면(아직 서명 키가 없을 때, AppImage가 쓸 수 없는 폴더에 있을 때) **다운로드
  페이지 열기**만 보입니다. 프로그램을 닫고 새 설치 파일을 실행하세요. 0.2.0-beta.1까지의
  버전은 항상 이렇게 업데이트합니다.

프로젝트와 작업 공간 폴더는 바뀌지 않습니다.

화면 언어는 한국어와 영어입니다.

## 직접 빌드

[README의 Build from source](../../README.md#build-from-source)를 보세요.
