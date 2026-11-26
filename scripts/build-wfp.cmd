@echo off
setlocal
pushd "%~dp0..\service"
cl /nologo /std:c++17 /EHsc /W4 /O2 /MT /D_WIN32_WINNT=0x0A00 /Fe:wfp.exe wfp.cpp
set result=%errorlevel%
popd
exit /b %result%
