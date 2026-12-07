// swift-tools-version: 6.0
import Foundation
import PackageDescription

let sourceRoots: Set<String> = ["ios", "common"]

let excludedPaths: [String] =
    ((try? FileManager.default.contentsOfDirectory(atPath: Context.packageDirectory)) ?? [])
    .filter { !sourceRoots.contains($0) && $0 != "Package.swift" }

let headerSearchPaths = ["ios", "common/cpp"]

let package = Package(
    name: "ReactNativeNanoIcons",
    platforms: [.iOS("15.1")],
    products: [
        .library(name: "ReactNativeNanoIcons", targets: ["ReactNativeNanoIcons"]),
    ],
    dependencies: [
        .package(name: "ReactNative", path: "../../../../xcframeworks"),
        .package(name: "React-GeneratedCode", path: "../../../ios"),
    ],
    targets: [
        .target(
            name: "ReactNativeNanoIcons",
            dependencies: [
                .product(name: "ReactHeaders", package: "ReactNative"),
                .product(name: "ReactNativeHeaders", package: "ReactNative"),
                .product(name: "ReactNativeDependenciesHeaders", package: "ReactNative"),
                .product(name: "ReactAppHeaders", package: "React-GeneratedCode"),
            ],
            path: ".",
            exclude: excludedPaths,
            sources: ["ios", "common/cpp"],
            publicHeadersPath: "ios",
            cSettings: headerSearchPaths.map { .headerSearchPath($0) } + [
                .define("RCT_NEW_ARCH_ENABLED", to: "1"),
            ],
            cxxSettings: headerSearchPaths.map { .headerSearchPath($0) } + [
                .define("RCT_NEW_ARCH_ENABLED", to: "1"),
                .define("DEBUG", .when(configuration: .debug)),
                .define("NDEBUG", .when(configuration: .release)),
            ],
            linkerSettings: [
                .linkedFramework("UIKit"),
                .linkedFramework("Foundation"),
                .linkedFramework("CoreGraphics"),
            ]
        ),
    ],
    cxxLanguageStandard: .cxx20
)
