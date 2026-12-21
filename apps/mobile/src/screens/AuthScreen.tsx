import { Button } from '../components/primitives';
import {
  ActivityIndicator,
  Image,
  Linking,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { WEB_URL } from '../config';
import type { YoloDayApp } from '../hooks/useYoloDayApp';

// Loading / sign-in / paywall / device-limit screens.
export function AuthScreen(props: Pick<YoloDayApp, 'lang' | 'setLang' | 'name' | 'authState' | 'user' | 'authView' | 'authName' | 'setAuthName' | 'email' | 'setEmail' | 'password' | 'setPassword' | 'code' | 'setCode' | 'devCode' | 'authError' | 'setAuthError' | 'authInfo' | 'busy' | 'c' | 't' | 'styles' | 'logout' | 'refreshMe' | 'switchAuthView' | 'oauthLogin' | 'signIn' | 'signUp' | 'verifySignUp' | 'requestPasswordReset' | 'replaceDevice' | 'done'>) {
  const {
    lang,
    setLang,
    authState,
    user,
    authView,
    authName,
    setAuthName,
    email,
    setEmail,
    password,
    setPassword,
    code,
    setCode,
    devCode,
    authError,
    setAuthError,
    authInfo,
    busy,
    c,
    t,
    styles,
    logout,
    refreshMe,
    switchAuthView,
    oauthLogin,
    signIn,
    signUp,
    verifySignUp,
    requestPasswordReset,
    replaceDevice,
  } = props;
  const authMessages = (
    <>
      {authError ? <Text style={styles.authError}>{authError}</Text> : null}
      {authInfo ? <Text style={styles.authInfo}>{authInfo}</Text> : null}
      {devCode ? (
        <Text style={styles.authInfo}>
          {t.devCode}: {devCode}
        </Text>
      ) : null}
    </>
  );
  // Shared by the sign-in and create-account screens, below the divider.
  // Text-only provider buttons — no letter badges/icons.
  const dividerAndProviders = (
    <>
      <View style={styles.dividerRow}>
        <View style={styles.dividerLine} />
        <Text style={styles.dividerText}>{t.or}</Text>
        <View style={styles.dividerLine} />
      </View>
      <Button
        onPress={() => void oauthLogin('google')}
        disabled={busy !== null}
        style={styles.oauthBtn}
        pressedStyle={styles.pressed}
        textStyle={styles.oauthBtnText}
        label={busy === 'google' ? t.pleaseWait : t.continueGoogle}
      />
      <Button
        onPress={() => void oauthLogin('github')}
        disabled={busy !== null}
        style={styles.oauthBtn}
        pressedStyle={styles.pressed}
        textStyle={styles.oauthBtnText}
        label={busy === 'github' ? t.pleaseWait : t.continueGitHub}
      />
    </>
  );
  return (
    <View style={styles.screen}>
      <StatusBar style="light" />
      <ScrollView contentContainerStyle={styles.authContent} keyboardShouldPersistTaps="handled">
        <Pressable
          onPress={() => setLang(lang === 'en' ? 'hi' : 'en')}
          style={styles.langToggle}
          hitSlop={8}
          accessibilityLabel={t.language}
        >
          <Text style={styles.langToggleText}>{lang === 'en' ? 'हिन्दी' : 'English'}</Text>
        </Pressable>
        <Image
          source={require('../../assets/duck-peek3.png')}
          style={styles.authDuck}
          resizeMode="contain"
          accessibilityLabel="YoloDay"
        />
        <Text style={styles.authTitle}>YoloDay</Text>

        {authState === 'loading' && (
          <View style={styles.authLoading}>
            <ActivityIndicator color={c.yellow} />
            <Text style={styles.authTagline}>{t.checking}</Text>
          </View>
        )}

        {authState === 'login' && (
          <>
            <View style={styles.authCard}>
              {authView === 'signin' && (
                <>
                  <Text style={styles.authHeading}>{t.signIn}</Text>
                  <TextInput
                    keyboardAppearance="dark"
                    selectionColor={c.yellow}
                    cursorColor={c.yellow}
                    value={email}
                    onChangeText={setEmail}
                    placeholder={t.email}
                    placeholderTextColor={c.faint}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    returnKeyType="next"
                    style={styles.authInput}
                  />
                  <TextInput
                    keyboardAppearance="dark"
                    selectionColor={c.yellow}
                    cursorColor={c.yellow}
                    value={password}
                    onChangeText={setPassword}
                    placeholder={t.password}
                    placeholderTextColor={c.faint}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="current-password"
                    returnKeyType="done"
                    onSubmitEditing={() => void signIn()}
                    style={styles.authInput}
                  />
                  <Button
                    onPress={() => void signIn()}
                    disabled={busy !== null}
                    style={styles.primaryBtn}
                    pressedStyle={styles.pressed}
                    textStyle={styles.primaryBtnText}
                    label={busy === 'signin' ? t.pleaseWait : t.signIn}
                  />
                  <Pressable
                    onPress={() => switchAuthView('forgot')}
                    disabled={busy !== null}
                    hitSlop={8}
                    style={styles.textLink}
                  >
                    <Text style={styles.textLinkText}>{t.forgotPassword}</Text>
                  </Pressable>
                  {dividerAndProviders}
                  <Pressable
                    onPress={() => switchAuthView('create')}
                    disabled={busy !== null}
                    hitSlop={8}
                    style={styles.textLink}
                  >
                    <Text style={styles.textLinkText}>{t.createAccount}</Text>
                  </Pressable>
                </>
              )}

              {authView === 'create' && (
                <>
                  <Text style={styles.authHeading}>{t.createAccount}</Text>
                  <TextInput
                    keyboardAppearance="dark"
                    selectionColor={c.yellow}
                    cursorColor={c.yellow}
                    value={authName}
                    onChangeText={setAuthName}
                    placeholder={t.name}
                    placeholderTextColor={c.faint}
                    autoCapitalize="words"
                    autoComplete="name"
                    returnKeyType="next"
                    style={styles.authInput}
                  />
                  <TextInput
                    keyboardAppearance="dark"
                    selectionColor={c.yellow}
                    cursorColor={c.yellow}
                    value={email}
                    onChangeText={setEmail}
                    placeholder={t.email}
                    placeholderTextColor={c.faint}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    returnKeyType="next"
                    style={styles.authInput}
                  />
                  <TextInput
                    keyboardAppearance="dark"
                    selectionColor={c.yellow}
                    cursorColor={c.yellow}
                    value={password}
                    onChangeText={setPassword}
                    placeholder={t.passwordCreate}
                    placeholderTextColor={c.faint}
                    secureTextEntry
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="new-password"
                    returnKeyType="done"
                    onSubmitEditing={() => void signUp()}
                    style={styles.authInput}
                  />
                  <Button
                    onPress={() => void signUp()}
                    disabled={busy !== null}
                    style={styles.primaryBtn}
                    pressedStyle={styles.pressed}
                    textStyle={styles.primaryBtnText}
                    label={busy === 'signup' ? t.pleaseWait : t.createAccount}
                  />
                  {dividerAndProviders}
                  <Pressable
                    onPress={() => switchAuthView('signin')}
                    disabled={busy !== null}
                    hitSlop={8}
                    style={styles.textLink}
                  >
                    <Text style={styles.textLinkText}>{t.signIn}</Text>
                  </Pressable>
                </>
              )}

              {authView === 'signup-code' && (
                <>
                  <Text style={styles.authHeading}>{t.checkEmail}</Text>
                  <Text style={styles.authSubtext}>
                    {t.codeSentTo.replace('{email}', email.trim().toLowerCase())}
                  </Text>
                  <TextInput
                    keyboardAppearance="dark"
                    selectionColor={c.yellow}
                    cursorColor={c.yellow}
                    value={code}
                    onChangeText={(value) => setCode(value.replace(/\D/g, '').slice(0, 6))}
                    placeholder={t.code}
                    placeholderTextColor={c.faint}
                    keyboardType="number-pad"
                    autoComplete="one-time-code"
                    maxLength={6}
                    returnKeyType="done"
                    onSubmitEditing={() => void verifySignUp()}
                    style={[styles.authInput, styles.codeInput]}
                  />
                  <Button
                    onPress={() => void verifySignUp()}
                    disabled={busy !== null}
                    style={styles.primaryBtn}
                    pressedStyle={styles.pressed}
                    textStyle={styles.primaryBtnText}
                    label={busy === 'verify-signup' ? t.pleaseWait : t.verify}
                  />
                  <Pressable
                    onPress={() => void signUp(true)}
                    disabled={busy !== null}
                    hitSlop={8}
                    style={styles.textLink}
                  >
                    <Text style={styles.textLinkText}>
                      {busy === 'signup' ? t.pleaseWait : t.resendCode}
                    </Text>
                  </Pressable>
                  <Pressable
                    onPress={() => switchAuthView('create')}
                    disabled={busy !== null}
                    hitSlop={8}
                    style={styles.textLink}
                  >
                    <Text style={styles.textLinkText}>{t.back}</Text>
                  </Pressable>
                </>
              )}

              {authView === 'forgot' && (
                <>
                  <Text style={styles.authHeading}>{t.resetTitle}</Text>
                  <TextInput
                    keyboardAppearance="dark"
                    selectionColor={c.yellow}
                    cursorColor={c.yellow}
                    value={email}
                    onChangeText={setEmail}
                    placeholder={t.email}
                    placeholderTextColor={c.faint}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    autoCorrect={false}
                    autoComplete="email"
                    returnKeyType="done"
                    onSubmitEditing={() => void requestPasswordReset()}
                    style={styles.authInput}
                  />
                  <Button
                    onPress={() => void requestPasswordReset()}
                    disabled={busy !== null}
                    style={styles.primaryBtn}
                    pressedStyle={styles.pressed}
                    textStyle={styles.primaryBtnText}
                    label={busy === 'forgot' ? t.pleaseWait : t.sendResetLink}
                  />
                  <Pressable
                    onPress={() => switchAuthView('signin')}
                    disabled={busy !== null}
                    hitSlop={8}
                    style={styles.textLink}
                  >
                    <Text style={styles.textLinkText}>{t.backToSignIn}</Text>
                  </Pressable>
                </>
              )}

              {authView === 'forgot-sent' && (
                <>
                  <Text style={styles.authHeading}>{t.checkEmail}</Text>
                  <Text style={styles.authSubtext}>{t.resetLinkSent}</Text>
                  <Pressable
                    onPress={() => switchAuthView('signin')}
                    disabled={busy !== null}
                    hitSlop={8}
                    style={styles.textLink}
                  >
                    <Text style={styles.textLinkText}>{t.backToSignIn}</Text>
                  </Pressable>
                </>
              )}

              {authMessages}
              <Text style={styles.authSubtext}>{t.priceNote}</Text>
            </View>
          </>
        )}

        {authState === 'paywall' && (
          <View style={styles.authCard}>
            <Text style={styles.paywallTitle}>{t.paywallTitle}</Text>
            <View style={styles.priceRow}>
              <Text style={styles.paywallPrice}>₹99</Text>
              <Text style={styles.paywallOnce}>{t.paywallOnce}</Text>
            </View>
            <View style={styles.benefits}>
              {t.paywallBenefits.map((benefit) => (
                <View key={benefit} style={styles.benefitRow}>
                  <View style={styles.benefitCheck}>
                    <Text style={styles.benefitCheckText}>✓</Text>
                  </View>
                  <Text style={styles.benefitText}>{benefit}</Text>
                </View>
              ))}
            </View>
            <Text style={styles.paywallBody}>{t.paywallBody}</Text>
            {user?.email ? <Text style={styles.authInfo}>{user.email}</Text> : null}
            <Pressable
              onPress={() => {
                Linking.openURL(`${WEB_URL}/pricing`).catch(() =>
                  setAuthError(t.couldNotOpen.replace('{url}', `${WEB_URL}/pricing`)),
                );
              }}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.primaryBtnText}>{t.getLifetime}</Text>
            </Pressable>
            <Button
              onPress={() => void refreshMe(true)}
              disabled={busy !== null}
              style={styles.secondaryBtn}
              pressedStyle={styles.pressed}
              textStyle={styles.secondaryBtnText}
              label={busy === 'refresh' ? t.pleaseWait : t.paidRefresh}
            />
            {authMessages}
            <Pressable onPress={() => void logout()} hitSlop={8} style={styles.logoutLink}>
              <Text style={styles.logoutLinkText}>{t.logout}</Text>
            </Pressable>
          </View>
        )}

        {authState === 'device-limit' && (
          <>
            <Text style={styles.authTagline}>{t.deviceLimitTitle}</Text>
            <Text style={styles.paywallBody}>{t.deviceLimitBody}</Text>
            {user?.email ? <Text style={styles.authInfo}>{user.email}</Text> : null}
            <View style={styles.authCard}>
              <Button
                onPress={() => void replaceDevice()}
                disabled={busy !== null}
                style={styles.primaryBtn}
                pressedStyle={styles.pressed}
                textStyle={styles.primaryBtnText}
                label={busy === 'replace-device' ? t.pleaseWait : t.replaceDevice}
              />
              {authMessages}
            </View>
            <Pressable onPress={() => void logout()} hitSlop={8} style={styles.logoutLink}>
              <Text style={styles.logoutLinkText}>{t.logout}</Text>
            </Pressable>
          </>
        )}
      </ScrollView>
    </View>
  );
}
