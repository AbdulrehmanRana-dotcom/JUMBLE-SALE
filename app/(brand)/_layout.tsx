import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Tabs } from 'expo-router';
import React from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import {
  emitBrandAgentTabReset,
  emitBrandExploreTabReset,
  emitBrandHomeTabReset,
  emitBrandPostsTabReset,
  emitBrandProfileTabReset,
} from '@/lib/tabEvents';
import { colors, typography } from '@/theme';

export default function BrandLayout() {
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      detachInactiveScreens={false}
      screenOptions={{
        headerShown: false,
        lazy: true,
        freezeOnBlur: false,
        tabBarHideOnKeyboard: true,
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.textMuted,
        tabBarStyle: {
          backgroundColor: '#121214',
          borderTopColor: colors.border,
          height: 64 + insets.bottom,
          paddingBottom: insets.bottom > 0 ? insets.bottom : 8,
          paddingTop: 8,
        },
        tabBarLabelStyle: {
          fontFamily: typography.caption.fontFamily,
          fontSize: 11,
          fontWeight: '600',
        },
      }}>
      {/* 1. Home Tab */}
      <Tabs.Screen
        name="index"
        listeners={() => ({
          tabPress: () => {
            emitBrandHomeTabReset();
          },
        })}
        options={{
          title: 'Home',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? 'home' : 'home-outline'}
              size={22}
              color={color}
            />
          ),
        }}
      />

      {/* 2. Explore Tab */}
      <Tabs.Screen
        name="explore"
        listeners={() => ({
          tabPress: () => {
            emitBrandExploreTabReset();
          },
        })}
        options={{
          title: 'Explore',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? 'compass' : 'compass-outline'}
              size={22}
              color={color}
            />
          ),
        }}
      />

      {/* 3. Posts Tab (Middle Tab - Upload, Delete, Edit) */}
      <Tabs.Screen
        name="posts"
        listeners={() => ({
          tabPress: () => {
            emitBrandPostsTabReset();
          },
        })}
        options={{
          title: 'Posts',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? 'documents' : 'documents-outline'}
              size={22}
              color={color}
            />
          ),
        }}
      />

      {/* 4. Agent Tab (AI Marketing Agent) */}
      <Tabs.Screen
        name="agent"
        listeners={() => ({
          tabPress: () => {
            emitBrandAgentTabReset();
          },
        })}
        options={{
          title: 'Agent',
          tabBarIcon: ({ color, focused }) => (
            <MaterialCommunityIcons
              name={focused ? 'robot' : 'robot-outline'}
              size={24}
              color={color}
            />
          ),
        }}
      />

      {/* 5. Profile Tab */}
      <Tabs.Screen
        name="profile"
        listeners={() => ({
          tabPress: () => {
            emitBrandProfileTabReset();
          },
        })}
        options={{
          title: 'Profile',
          tabBarIcon: ({ color, focused }) => (
            <Ionicons
              name={focused ? 'person' : 'person-outline'}
              size={22}
              color={color}
            />
          ),
        }}
      />

      {/* Hidden Screens */}
      <Tabs.Screen
        name="deal/[id]"
        options={{
          href: null,
          tabBarStyle: { display: 'none' },
        }}
      />
      <Tabs.Screen
        name="create-deal"
        options={{
          href: null,
        }}
      />
      <Tabs.Screen
        name="pending"
        options={{
          href: null,
          tabBarStyle: { display: 'none' },
        }}
      />
      <Tabs.Screen
        name="rejected"
        options={{
          href: null,
          tabBarStyle: { display: 'none' },
        }}
      />
    </Tabs>
  );
}
