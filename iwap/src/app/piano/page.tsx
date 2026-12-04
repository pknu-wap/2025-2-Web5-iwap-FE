"use client";

import {
  useRef,
  useState,
  useEffect,
  useLayoutEffect,
  useCallback,
  type ChangeEvent,
} from "react";
import { useRouter } from "next/navigation";
import FullScreenView from "@/components/ui/FullScreenView";
import CloseButton from "@/components/ui/CloseButton";
import { useRecorder } from "@/components/piano/recorder/useRecorder";
import RecorderButton from "@/components/piano/recorder/RecorderButton";
import Piano from "@/components/piano/keyboard/Piano";
import PianoBackendManager, {
  type MidiTransportControls,
  type ConversionContext,
  type MidiReadyPayload,
  getBackendUrl,
} from "@/components/piano/PianoBackendManager";
import MidiPlayerBar from "@/components/piano/player/MidiPlayerBar";
import { ProjectIntroModal } from "@/components/sections/ProjectIntroSections";
import { useTheme } from "@/components/theme/ThemeProvider";
import ThemeToggle from "@/components/ui/ThemeToggle";
import LoadingIndicator from "@/components/ui/LoadingIndicator";

type BackendStatus = "checking" | "online" | "offline";

const BACKEND_OFFLINE_NOTICE = "지금은 변환 서버가 닫혀 있어 음성 변환을 할 수 없어요";

export default function VoiceToPiano() {
  const { theme } = useTheme();
  const pageTitle = "P!ano";
  const pageSubtitle = "음성을 피아노로 변환하기";

  const {
    isRecording,
    isProcessing,
    audioUrl,
    audioFile,
    startRecording,
    stopRecording,
    setAudioFromFile,
    reset,
  } = useRecorder();

  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === "undefined") return false;
    return window.matchMedia("(max-width: 767px)").matches;
  });

  // [추가] Safari 브라우저 감지 상태
  const [isSafari, setIsSafari] = useState(false);

  useEffect(() => {
    // Safari 감지 로직 (Client Side에서만 실행)
    if (typeof window !== "undefined" && navigator.userAgent) {
      const ua = navigator.userAgent.toLowerCase();
      // 'safari'가 포함되어 있으면서 'chrome'이나 'android'가 포함되지 않은 경우를 Safari로 간주
      // (Chrome 브라우저도 userAgent에 Safari 문자열을 포함하기 때문)
      const isSafariBrowser = ua.indexOf("safari") > -1 && ua.indexOf("chrome") < 0;
      setIsSafari(isSafariBrowser);
    }
  }, []);

  const [status, setStatus] = useState("");
  // [추가 1] 녹음 종료 직후 즉시 UI 전환을 위한 임시 상태
  const [isStopping, setIsStopping] = useState(false);

  // 변환 백엔드 서버 상태. 닫혀 있으면 녹음 대신 피아노 건반을 먼저 보여준다.
  const [backendStatus, setBackendStatus] = useState<BackendStatus>("checking");

  const checkBackend = useCallback(async () => {
    try {
      const res = await fetch("/api/piano/health", { cache: "no-store" });
      const data = (await res.json()) as { online?: boolean };
      const online = Boolean(data.online);
      setBackendStatus(online ? "online" : "offline");
      return online;
    } catch {
      setBackendStatus("offline");
      return false;
    }
  }, []);

  useEffect(() => {
    void checkBackend();
  }, [checkBackend]);

  // 녹음/저장 중에는 화면을 바꾸지 않는다 (확인 결과가 늦게 와도 진행 중인 작업을 끊지 않도록)
  const isKeyboardOnly =
    backendStatus === "offline" && !audioUrl && !isRecording && !isProcessing && !isStopping;
  /** 피아노 건반 화면(결과 화면 또는 서버 닫힘 화면)이 보이는 상태 */
  const isKeyboardView = Boolean(audioUrl) || isKeyboardOnly;

  const [transport, setTransport] = useState<MidiTransportControls | null>(null);
  const [transportDuration, setTransportDuration] = useState(0);
  const [transportPosition, setTransportPosition] = useState(0);
  const [isTransportPlaying, setIsTransportPlaying] = useState(false);

  const midiDownloadUrlRef = useRef<string | null>(null);
  const [midiDownload, setMidiDownload] = useState<{
    url: string;
    filename: string;
  } | null>(null);

  const [showIntro, setShowIntro] = useState(true);
  const conversionContextRef = useRef<ConversionContext | null>(null);
  const audioUrlRef = useRef<string | null>(null);

  useLayoutEffect(() => {
    audioUrlRef.current = audioUrl;
    // [추가 4] 오디오 URL이 생성되면(저장 완료 시) Stopping 상태 해제
    if (audioUrl) {
        setIsStopping(false);
    }

    if (audioUrl && !isProcessing && !transport) {
      setStatus("분석 준비 중...");
    }
  }, [audioUrl, isProcessing, transport]);

  useEffect(() => {
    if (isKeyboardView && isMobile) {
      window.dispatchEvent(
        new CustomEvent("iwap:toggle-theme-btn", { detail: { hidden: true } })
      );
    } else {
      window.dispatchEvent(
        new CustomEvent("iwap:toggle-theme-btn", { detail: { hidden: false } })
      );
    }
    return () => {
      window.dispatchEvent(
        new CustomEvent("iwap:toggle-theme-btn", { detail: { hidden: false } })
      );
    };
  }, [isKeyboardView, isMobile]);

  const router = useRouter();
  const mp3AudioRef = useRef<HTMLAudioElement | null>(null);

  const handleMidi = useCallback(
    ({ type, note }: { type: "on" | "off"; note: number }) => {
      if (typeof window !== "undefined") {
        window.dispatchEvent(
          new CustomEvent("piano:event", {
            detail: { type, note },
          })
        );
      }
    },
    []
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia("(max-width: 767px)");
    const updateIsMobile = () => setIsMobile(mediaQuery.matches);
    updateIsMobile();
    mediaQuery.addEventListener("change", updateIsMobile);
    return () => {
      mediaQuery.removeEventListener("change", updateIsMobile);
    };
  }, []);

  useEffect(() => {
    (window as any).pushMidi = handleMidi;
    return () => {
      delete (window as any).pushMidi;
    };
  }, [handleMidi]);

  useEffect(() => {
    if (!transport) return;

    const updateTransportState = () => {
      const state = transport.getState();
      const currentPosition = transport.getPosition();
      const hasDuration = transportDuration > 0;
      
      if (state === "stopped") {
        setTransportPosition((prev) => (prev !== 0 ? 0 : prev));
        setIsTransportPlaying(false);
        
        if (mp3AudioRef.current && !mp3AudioRef.current.paused && mp3AudioRef.current.ended) {
            mp3AudioRef.current.currentTime = 0;
        }
        return;
      }

      const nextPosition = hasDuration
        ? Math.min(transportDuration, currentPosition)
        : currentPosition;
        
      setTransportPosition(nextPosition);
      setIsTransportPlaying(state === "started");
    };

    const intervalId = window.setInterval(updateTransportState, 50);
    updateTransportState();
    
    return () => {
      window.clearInterval(intervalId);
    };
  }, [transport, transportDuration]);

  const headerHiddenRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handlePickUpload = useCallback(() => {
    fileInputRef.current?.click();
  }, []);

  const handleFileSelected = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const files = event.target.files;
      const file = files && files[0];
      if (!file) return;

      const allowedTypes = new Set([
        "audio/mpeg", "audio/wav", "audio/webm", "audio/mp4", "audio/aac", "audio/ogg", "audio/flac",
      ]);

      if (!allowedTypes.has(file.type)) {
        setStatus("지원되지 않는 오디오 형식입니다.");
        event.target.value = "";
        return;
      }

      const maxSize = 4.6 * 1024 * 1024;
      if (file.size > maxSize) {
        setStatus("파일 크기는 4.5MB를 초과할 수 없습니다.");
        event.target.value = "";
        setTimeout(() => setStatus(""), 3000);
        return;
      }

      setStatus("파일 분석 준비 중...");
      setAudioFromFile(file);
      event.target.value = "";
    },
    [setAudioFromFile, setStatus]
  );

  // [추가 2] 녹음 종료 래퍼 함수
  const handleStopRecording = useCallback(() => {
    setIsStopping(true); // 즉시 UI 상태 변경
    stopRecording();     // 실제 로직 실행
  }, [stopRecording]);

  useLayoutEffect(() => {
    if (typeof window === "undefined") return;
    const hidden = isKeyboardView && isMobile;
    if (headerHiddenRef.current === hidden) return;
    headerHiddenRef.current = hidden;
    window.dispatchEvent(
      new CustomEvent("iwap:toggle-header", {
        detail: { hidden },
      })
    );
  }, [isKeyboardView, isMobile]);

  useEffect(() => {
    return () => {
      if (!headerHiddenRef.current || typeof window === "undefined") return;
      window.dispatchEvent(
        new CustomEvent("iwap:toggle-header", {
          detail: { hidden: false },
        })
      );
      headerHiddenRef.current = false;
    };
  }, []);

  const clearMidiDownload = useCallback(() => {
    if (midiDownloadUrlRef.current) {
      URL.revokeObjectURL(midiDownloadUrlRef.current);
      midiDownloadUrlRef.current = null;
    }
    conversionContextRef.current = null;
    setMidiDownload(null);
  }, []);

  const disposeMp3Audio = useCallback(() => {
    const audio = mp3AudioRef.current;
    if (!audio) return;
    audio.pause();
    audio.src = "";
    audio.load();
    mp3AudioRef.current = null;
  }, []);

  const handleTransportReady = useCallback(
    (controls: MidiTransportControls, context?: ConversionContext) => {
      if (!audioUrlRef.current) return;
      if (context) {
        conversionContextRef.current = context;
      }
      setTransport(controls);
      setTransportDuration(controls.duration);
      setTransportPosition(0);
      setIsTransportPlaying(false);
      disposeMp3Audio();

      const currentUrl = audioUrlRef.current;
      const localSource = currentUrl && (currentUrl.startsWith("blob:") || currentUrl.startsWith("data:")) ? currentUrl : null;
      const effectiveContext = context ?? conversionContextRef.current;
      const remoteSource = effectiveContext
        ? getBackendUrl(`/api/piano/mp3/${encodeURIComponent(effectiveContext.requestId)}`)
        : getBackendUrl("/api/piano/mp3");
      const shouldUseRemote = Boolean(effectiveContext) || !localSource;
      const source = shouldUseRemote ? remoteSource : localSource;

      const mp3 = new Audio(source!);
      mp3.preload = "auto";
      if (!localSource) {
        mp3.crossOrigin = "anonymous";
      }
      mp3.volume = 0.2;
      mp3.onended = () => { 
        controls.pause(); 
      };
      mp3AudioRef.current = mp3;

      setStatus("");

      setTimeout(() => {
        if (mp3AudioRef.current !== mp3) return;
        setIsTransportPlaying(true);
        void (async () => {
          try {
            await mp3.play();
            requestAnimationFrame(async () => {
                await controls.start();
            });
          } catch (err) {
            console.warn("Auto playback failed", err);
            setIsTransportPlaying(false);
          }
        })();
      }, 750);
    },
    [disposeMp3Audio]
  );

  const handleMidiReady = useCallback(
    ({ blob, filename, requestId, midiFilename, mp3Filename }: MidiReadyPayload) => {
      clearMidiDownload();
      conversionContextRef.current = { requestId, midiFilename, mp3Filename };
      const url = URL.createObjectURL(blob);
      midiDownloadUrlRef.current = url;
      setMidiDownload({ url, filename });
    },
    [clearMidiDownload]
  );

  useEffect(() => {
    return () => {
      clearMidiDownload();
      disposeMp3Audio();
    };
  }, [clearMidiDownload, disposeMp3Audio]);

  const handleTransportReset = useCallback(() => {
    setTransport(null);
    setTransportDuration(0);
    setTransportPosition(0);
    setIsTransportPlaying(false);
    setStatus("");
    clearMidiDownload();
    disposeMp3Audio();
  }, [clearMidiDownload, disposeMp3Audio]);

  /** 변환 실패 시 서버가 닫힌 것인지 다시 확인하고, 닫혔다면 건반 화면으로 돌아간다 */
  const handleConversionError = useCallback(async () => {
    const online = await checkBackend();
    if (online) return;
    setIsStopping(false);
    reset();
    handleTransportReset();
  }, [checkBackend, handleTransportReset, reset]);

  const handleTogglePlayback = useCallback(() => {
    if (!transport) return;
    
    if (isTransportPlaying) {
      transport.pause();
      mp3AudioRef.current?.pause();
      setIsTransportPlaying(false);
      return;
    }

    const currentPos = transport.getPosition();
    const isFinished = currentPos >= transportDuration - 0.1;

    setIsTransportPlaying(true);
    
    void (async () => {
      const audio = mp3AudioRef.current;
      
      if (isFinished) {
          transport.seek(0);
          if (audio) audio.currentTime = 0;
      } else if (audio) {
          const audioTime = audio.currentTime;
          if (Math.abs(audioTime - currentPos) > 0.2 && currentPos > 0.5) {
              transport.seek(audioTime);
          }
      }

      if (audio) {
        try {
          await audio.play();
          await transport.start();
        } catch (err) {
          console.warn("MP3 playback failed", err);
          await transport.start();
        }
      } else {
        await transport.start();
      }
    })();
  }, [transport, isTransportPlaying, transportDuration]);

  const handleSeek = useCallback((seconds: number, resume: boolean) => {
    if (!transport) return;
    const clamped = Math.max(0, Math.min(transportDuration, seconds));
    setTransportPosition(clamped);
    const audio = mp3AudioRef.current;
    if (audio) audio.currentTime = clamped;
    
    if (resume) {
      transport.pause();
      transport.seek(clamped, false);
      void (async () => {
        if (audio) {
          try { await audio.play(); await transport.start(); } 
          catch (err) { await transport.start(); }
        } else { await transport.start(); }
      })();
      setIsTransportPlaying(true);
    } else {
      transport.seek(clamped, false);
      if (audio) audio.pause();
    }
  }, [transport, transportDuration]);

  const handleRewind = useCallback(() => {
    if (!transport) return;
    transport.seek(0, isTransportPlaying);
    setTransportPosition(0);
    const audio = mp3AudioRef.current;
    if (audio) {
      audio.currentTime = 0;
      if (isTransportPlaying) void audio.play().catch(() => {});
      else audio.pause();
    }
  }, [transport, isTransportPlaying]);

  const handleDownloadMidi = useCallback(() => {
    if (!midiDownload) return;
    const link = document.createElement("a");
    link.href = midiDownload.url;
    link.download = midiDownload.filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }, [midiDownload]);

  const handleGoBack = () => {
    if (audioUrl) {
      setIsStopping(false); // 리셋 시 상태 해제
      reset();
      handleTransportReset();
    } else {
      router.back();
    }
  };

  const hasTransport = Boolean(transport);
  const isReadyToRenderResult = Boolean(audioUrl);
  const isConversionFinished = Boolean(transport);

  const themeTextClass = theme === "dark" ? "!text-white" : "!text-black";
  const loadingTextClass = `text-base md:text-lg font-bold text-center break-keep ${themeTextClass}`;

  /**
   * 피아노 건반 화면 (데스크톱: 가로 배치 / 모바일: 90도 회전한 전체 화면)
   * 변환 결과 재생과 서버 닫힘 안내에서 함께 사용한다.
   */
  const renderKeyboardView = (notice: string | null) => (
    <>
      <div className="hidden md:flex w-full flex-col items-center gap-6">
        {notice ? <p className="text-lg text-center whitespace-nowrap">{notice}</p> : null}

        <div className="relative flex items-center justify-center w-full overflow-visible md:h-[10px] md:py-6 min-h-[30vh] py-10" style={{ height: "120px", paddingTop: "25px", paddingBottom: "30px" }}>
          <div className="overflow-visible" style={{ transform: "scale(0.8)", transformOrigin: "top center", overflow: "visible" }}>
            <Piano />
          </div>
        </div>
      </div>

      <div className="md:hidden absolute top-1/2 left-1/2 w-dvh h-dvw transform -translate-x-1/2 -translate-y-1/2 rotate-90 flex flex-col items-center justify-center overflow-hidden p-4 z-50">
        <div className="absolute inset-0 pointer-events-none z-0" style={{ background: "linear-gradient(to bottom, rgba(139, 139, 188, 0), rgba(139, 139, 188, 0.3))" }} />
        <header className="w-full flex justify-between items-start px-6 pt-4 z-10">
          <div className="flex flex-col items-start ">
            <h1 className="text-[30px] font-semibold">{pageTitle}</h1>
            <p className="text-[12px] font-semilight">{pageSubtitle}</p>
          </div>
          <CloseButton onClick={handleGoBack} darkBackground={theme === "dark"} />
        </header>

        <div className="flex-1 flex flex-col items-center justify-center w-full z-10">
          {notice ? (
            <p className="text-sm font-medium text-center mb-2">{notice}</p>
          ) : (
            <div className="h-3 mb-2"></div>
          )}
          <div className="transform origin-center scale-[0.5]">
            <Piano />
          </div>
        </div>

        {hasTransport && (
          <footer className="w-full flex justify-center pb-2 z-10">
            <MidiPlayerBar
              isPlaying={isTransportPlaying}
              duration={transportDuration}
              position={transportPosition}
              onTogglePlay={handleTogglePlayback}
              onSeek={handleSeek}
              onRewind={handleRewind}
              onDownload={handleDownloadMidi}
              canDownload={Boolean(midiDownload)}
              disabled={!hasTransport || transportDuration <= 0}
              className="max-w-xl"
            />
          </footer>
        )}

        <div className="absolute bottom-4 right-4 z-50">
          <ThemeToggle className={theme === "dark" ? "shadow-none" : "shadow-lg shadow-black/10"} />
        </div>
      </div>
    </>
  );

  return (
    <div className="flex flex-col">
      <ProjectIntroModal
        projects={["piano"]}
        open={showIntro}
        onClose={() => setShowIntro(false)}
      />
      <div className="relative w-full h-dvh md:h-[calc(100dvh-60px)]">
        <FullScreenView
          title="P!ano"
          subtitle="음성을 피아노로 변환하기"
          goBack={false}
          onClose={handleGoBack}
          className="font-[Pretendard]"
          backgroundUrl={
            theme === "dark"
              ? "/images/bg-dark/piano_dark.webp"
              : "/images/bg-light/piano_light.webp"
          }
          darkBackground={theme === "dark"}
          titleClassName={`${isKeyboardView ? "hidden" : ""} md:block md:rotate-0 md:translate-x-0 md:translate-y-0`}
          subtitleClassName={`${isKeyboardView ? "hidden" : ""} md:block md:rotate-0 md:translate-x-0 md:translate-y-0`}
          closeButtonClassName={`${isKeyboardView ? "hidden" : ""} md:block md:rotate-0 md:translate-y-0`}
        >
          {isReadyToRenderResult && (
            <PianoBackendManager
              audioUrl={audioUrl}
              audioFile={audioFile}
              onMidiEvent={handleMidi}
              onStatusChange={setStatus}
              onTransportReady={handleTransportReady}
              onTransportReset={handleTransportReset}
              onMidiReady={handleMidiReady}
              onConversionError={handleConversionError}
            />
          )}

          <div
            className="absolute inset-0 pointer-events-none z-0"
            style={{
              background: "linear-gradient(to bottom, rgba(139, 139, 188, 0), rgba(139, 139, 188, 0.8))",
            }}
          />

          <main className="flex flex-col items-center justify-center w-full min-h-[calc(100svh-96px)] gap-4 overflow-visible relative z-10">
            <>
              <div
                className={`${
                  isKeyboardView ? "hidden" : "flex"
                } flex-col items-center justify-center gap-8 transform translate-y-[35px]`}
              >
                {!audioUrl && (
                  <>
                    {!isProcessing && !isStopping && ( // [수정] isStopping 체크 추가 (상태 메시지 숨김)
                      <div className="relative flex flex-col items-center justify-center">
                        <h1 className="text-2xl md:text-3xl font-bold text-center">
                          음성을 입력해주세요
                        </h1>
                        
                        {/* [추가] Safari 호환성 경고 메시지 (최우선 순위) 
                            - Safari이면 모바일 여부와 상관없이 이 메시지를 표시
                            - 위치 및 스타일은 모바일 경고와 동일하게 mb-16 적용
                        */}
                        {isSafari && !isRecording && (
                          <div className="absolute bottom-full mb-16 w-max max-w-[90vw] z-20">
                            <p className="text-red-500 font-medium text-xs md:text-sm bg-white/90 px-3 py-1 rounded-full shadow-sm backdrop-blur-sm animate-pulse text-center">
                              Safari에서는 작동하지 않을 수 있습니다.
                            </p>
                          </div>
                        )}

                        {/* [수정] 모바일 호환성 경고 메시지 
                           - 기존: isMobile && !isRecording
                           - 변경: isMobile && !isSafari && !isRecording
                           - Safari가 아닐 때만 표시 (Safari인 경우 위 메시지가 뜨므로 중복 방지)
                        */}
                        {isMobile && !isSafari && !isRecording && (
                          <div className="absolute bottom-full mb-16 w-max max-w-[90vw] z-20">
                            <p className="text-red-500 font-medium text-xs md:text-sm bg-white/90 px-3 py-1 rounded-full shadow-sm backdrop-blur-sm animate-pulse text-center">
                              모바일에서는 작동하지 않을 수 있습니다.
                            </p>
                          </div>
                        )}

                        {status && !isRecording && (
                          <div className="absolute bottom-full mb-4 w-max max-w-[90vw] z-20">
                            <p className="text-red-500 font-medium text-xs md:text-sm bg-white/90 px-3 py-1 rounded-full shadow-sm backdrop-blur-sm animate-pulse text-center">
                              {status}
                            </p>
                          </div>
                        )}
                      </div>
                    )}

                    {/* [수정] 로딩 상태 표시 조건에 isStopping 포함 */}
                    {(isProcessing || isStopping) ? (
                      <div className="relative z-[100] flex flex-col items-center justify-center gap-3 h-[30vh]">
                          <LoadingIndicator 
                           text="저장 중..." 
                           className={themeTextClass}
                           textClassName={loadingTextClass}
                          />
                      </div>
                    ) : (
                      <RecorderButton
                        isRecording={isRecording}
                        startRecording={startRecording}
                        stopRecording={handleStopRecording} // [수정] 래퍼 함수 연결
                      />
                    )}

                    {!isRecording && !isProcessing && !isStopping && (
                      <>
                        <button
                          type="button"
                          onClick={handlePickUpload}
                          className="w-[144px] h-[32px] md:w-[180px] md:h-[40px] rounded-[6px] text-[16px] md:text-[20px] font-SemiBold border-[1px] border-[#9D9DC5] bg-white text-black transition hover:border-[#9D9DC5] hover:bg-[#9D9DC5] hover:text-white -translate-y-20 inline-flex items-center justify-center gap-2 group"
                        >
                          <img src="/icons/upload_black.svg" alt="" className="w-5 h-5 block group-hover:hidden" aria-hidden="true" />
                          <img src="/icons/upload_white.svg" alt="" className="w-5 h-5 hidden group-hover:block" aria-hidden="true" />
                          <span className="relative top-[1px]">음원 업로드</span>
                        </button>
                        <input ref={fileInputRef} type="file" accept="audio/*" className="hidden" onChange={handleFileSelected} />
                      </>
                    )}
                    
                    {(isRecording || isProcessing || isStopping) && (
                      <div className="w-[144px] h-[32px] md:w-[180px] md:h-[40px] -translate-y-20" aria-hidden="true" />
                    )}
                  </>
                )}
              </div>

              {isReadyToRenderResult && (
                <>
                  {(isProcessing || !isConversionFinished) ? (
                      <div className="relative z-[100] flex flex-col items-center justify-center h-[30vh] gap-3">
                        <LoadingIndicator 
                          text={status || "분석 중..."}
                          className={themeTextClass}
                          textClassName={loadingTextClass}
                        />
                      </div>
                  ) : (
                    renderKeyboardView(status && !status.includes("중...") ? status : null)
                  )}
                </>
              )}

              {/* 변환 서버가 닫혀 있으면 녹음 대신 피아노 건반을 먼저 보여준다 */}
              {isKeyboardOnly && renderKeyboardView(BACKEND_OFFLINE_NOTICE)}
            </>
          </main>

          {hasTransport && isConversionFinished ? (
            <div className="hidden md:flex absolute bottom-6 left-0 right-0 justify-center z-50">
              <MidiPlayerBar
                isPlaying={isTransportPlaying}
                duration={transportDuration}
                position={transportPosition}
                onTogglePlay={handleTogglePlayback}
                onSeek={handleSeek}
                onRewind={handleRewind}
                onDownload={handleDownloadMidi}
                canDownload={Boolean(midiDownload)}
                disabled={!hasTransport || transportDuration <= 0}
                className="max-w-4xl"
              />
            </div>
          ) : null}
        </FullScreenView>
      </div>
    </div>
  );
}