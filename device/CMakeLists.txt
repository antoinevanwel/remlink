cmake_minimum_required(VERSION 3.16)
project(remlink_server VERSION 0.12.0 LANGUAGES CXX)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)

find_package(Qt6 REQUIRED COMPONENTS Gui Quick)
find_package(ZLIB REQUIRED)
qt_standard_project_setup(REQUIRES 6.5)

qt_add_executable(remlink-server
    src/main.cpp
    src/EpaperMode.cpp
    src/Evdev.cpp
    src/FrameWatch.cpp
    src/InkCanvas.cpp
    src/PenReader.cpp
    src/PowerKey.cpp
    src/TouchReader.cpp
    src/Wire.cpp
    src/XochitlScreen.cpp
)
target_compile_definitions(remlink-server PRIVATE SERVER_VERSION="${PROJECT_VERSION}")
target_compile_options(remlink-server PRIVATE -Wall -Wextra)
# The SDK's flags have -g: without the debug information the server is 130 KB, not 4.6 MB.
target_link_options(remlink-server PRIVATE $<$<CONFIG:Release>:-s>)
target_link_libraries(remlink-server PRIVATE Qt6::Gui Qt6::Quick ZLIB::ZLIB ${CMAKE_DL_LIBS})
