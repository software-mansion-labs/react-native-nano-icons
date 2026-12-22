import * as React from 'react';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import {
  createStackNavigator,
  createStackScreen,
} from '@react-navigation/stack';
import {
  createDrawerNavigator,
  createDrawerScreen,
} from '@react-navigation/drawer';
import {
  createMaterialTopTabNavigator,
  createMaterialTopTabScreen,
} from '@react-navigation/material-top-tabs';
import { Button, HeaderBackButton } from '@react-navigation/elements';

import { nativeNanoSymbol } from 'react-native-nano-icons/symbols';
import SFSymbolShowcase from './SFSymbolShowcase';

// Default-size icon for the header (sfSymbol iOS / image drawable Android).
const HEADER_ICON = () => nativeNanoSymbol('swm', 'multicolor');

const TINTED_ICON = () => nativeNanoSymbol('swm');

function Center({ label }: { label: string }) {
  return (
    <View style={styles.center}>
      <Text style={styles.body}>{label}</Text>
    </View>
  );
}

function DrawerA() {
  return (
    <Center label="Drawer screen — open the drawer to see DrawerItem icons" />
  );
}
function DrawerB() {
  return <Center label="Archive" />;
}

const DrawerDemo = createDrawerNavigator({
  screens: {
    Inbox: createDrawerScreen({
      screen: DrawerA,
      options: { drawerIcon: HEADER_ICON },
    }),
    Archive: createDrawerScreen({
      screen: DrawerB,
      options: { drawerIcon: HEADER_ICON },
    }),
  },
});

function TopA() {
  return <Center label="Top tab one" />;
}
function TopB() {
  return <Center label="Top tab two" />;
}

const TopTabsDemo = createMaterialTopTabNavigator({
  screenOptions: { tabBarShowIcon: true },
  screens: {
    One: createMaterialTopTabScreen({
      screen: TopA,
      options: { tabBarIcon: HEADER_ICON },
    }),
    Two: createMaterialTopTabScreen({
      screen: TopB,
      options: { tabBarIcon: HEADER_ICON },
    }),
  },
});

function ElementsHome() {
  const navigation = useNavigation('ElementsHome');

  return (
    <View style={styles.home}>
      <Text style={styles.section}>elements Button</Text>
      <View style={styles.row}>
        <Button variant="plain" icon={HEADER_ICON} onPress={() => {}}>
          Plain
        </Button>
        <Button variant="tinted" icon={TINTED_ICON} onPress={() => {}}>
          Tinted
        </Button>
        <Button variant="filled" icon={HEADER_ICON} onPress={() => {}}>
          Filled
        </Button>
      </View>

      <Text style={styles.section}>nested consumers</Text>
      <Button
        variant="tinted"
        onPress={() => navigation.navigate('DrawerDemo')}
      >
        Drawer (DrawerItem + toggle)
      </Button>
      <Button
        variant="tinted"
        onPress={() => navigation.navigate('TopTabsDemo')}
      >
        Material top tabs
      </Button>
      {Platform.OS === 'ios' ? (
        <Button
          variant="tinted"
          onPress={() => navigation.navigate('SFSymbols')}
        >
          SF Symbol modes
        </Button>
      ) : null}
    </View>
  );
}

const SystemShowcase = createStackNavigator({
  screenOptions: {
    // Custom icon on the right, rendered through elements' HeaderIcon
    // (the default back button is left untouched).
    headerRight: () => (
      <HeaderBackButton icon={HEADER_ICON()} onPress={() => {}} />
    ),
  },
  screens: {
    ElementsHome: createStackScreen({
      screen: ElementsHome,
      options: { title: 'Elements' },
    }),
    DrawerDemo: createStackScreen({
      screen: DrawerDemo,
      options: { title: 'Drawer', headerShown: false },
    }),
    TopTabsDemo: createStackScreen({
      screen: TopTabsDemo,
      options: { title: 'Material top tabs' },
    }),
    SFSymbols: createStackScreen({
      if: () => Platform.OS === 'ios',
      screen: SFSymbolShowcase,
      options: { title: 'SF Symbol modes' },
    }),
  },
});

export default SystemShowcase;

const styles = StyleSheet.create({
  home: { flex: 1, backgroundColor: '#fff', padding: 20, gap: 12 },
  section: { fontSize: 13, fontWeight: '600', color: '#444', marginTop: 8 },
  row: { flexDirection: 'row', gap: 10, flexWrap: 'wrap' },
  center: {
    flex: 1,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
  },
  body: { fontSize: 15, color: '#666', textAlign: 'center' },
});
